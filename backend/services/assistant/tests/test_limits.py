"""Fifty messages a day for a person, a sum a month for the service, eight calls for a message."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from decimal import Decimal
from uuid import uuid4
from zoneinfo import ZoneInfo

from openrouter_stub import Answer, called, words
from script import Gate, Script, call
from service import (
    message,
    read_events,
    read_until,
    results,
    results_of,
    text_of,
    types_of,
    until,
)
from sqlalchemy import create_engine, text
from test_openrouter import FIND_TASKS

from assistant.agent import history
from assistant.spending.limits import Limits

ALMATY = ZoneInfo("Asia/Almaty")


def refused(response):
    """The reason and the moment of a refusal."""
    assert response.status_code == 429, response.text
    body = response.json()
    assert body.keys() == {"detail", "answers_again_at"}
    return body["detail"], datetime.fromisoformat(body["answers_again_at"])


def test_after_the_messages_of_the_day_the_answer_is_when_to_come_back(
    serve, database_url
):
    script = Script(["Раз"], ["Два"], ["Другому"], ["Завтра"])
    service = serve(model=script.model, limits=Limits(daily_messages=2))
    chat = service.chat()
    chat.say("1")
    chat.say("2")
    asked = message("3")
    limit, again = refused(chat.ask(asked))
    today = datetime.now(ALMATY).replace(hour=0, minute=0, second=0, microsecond=0)
    assert (limit, again) == ("daily_messages", today + timedelta(days=1))
    # Another chat of the same person changes nothing, and nothing is left of the message.
    other = service.chat()
    other.authorization = chat.authorization
    refused(other.ask(message("3")))
    assert other.request("GET").status_code == 404
    assert len(chat.texts()) == 4
    # Everybody has a limit of their own.
    assert text_of(service.chat().say("1")) == "Другому"

    engine = create_engine(database_url)
    with engine.begin() as db:
        db.execute(text("UPDATE message_days SET day = day - 1"))
    engine.dispose()
    assert text_of(list(read_events(chat.ask(asked)))) == "Завтра"


def test_a_repeated_request_and_results_of_functions_are_not_messages(serve):
    script = Script([call("find_tasks", "{}", "call-1")], ["Нашёл"], ["Два"])
    chat = serve(
        model=script.model, tools=[FIND_TASKS], limits=Limits(daily_messages=2)
    ).chat()
    asked = message("Найди")
    for _ in range(3):
        assert chat.ask(asked).status_code == 200
    assert chat.ask(results(call_1="одна")).status_code == 200
    assert text_of(chat.say("Ещё")) == "Два"
    refused(chat.ask(message("И ещё")))


def test_another_try_counts_only_after_stop(serve):
    script = Script(["Начало", ValueError()], ["Начало ", Gate()], ["Ответ"])
    chat = serve(model=script.model, limits=Limits(daily_messages=1)).chat()
    chat.ask(message("Вопрос", "m1"))
    assert chat.read()["last_reply"]["status"] == "interrupted"
    # The Assistant had failed, not the person.
    again = message("Вопрос", "m1")
    with chat.asking(again) as response:
        read_until(read_events(response), "Начало")
        chat.stop(again["id"])
    refused(chat.ask(message("Вопрос", "m1")))
    # The stopped reply is still there.
    assert chat.texts() == [("user", "Вопрос"), ("assistant", "Начало ")]


def test_messages_at_the_same_time_do_not_pass_the_limit_together(serve):
    script = Script(*[["Ответ"]] * 3)
    service = serve(model=script.model, limits=Limits(daily_messages=3))
    chats = [service.chat() for _ in range(12)]
    for chat in chats:
        chat.authorization = chats[0].authorization
    with ThreadPoolExecutor(12) as pool:
        statuses = list(
            pool.map(lambda chat: chat.ask(message("Раз")).status_code, chats)
        )
    assert sorted(statuses) == [200] * 3 + [429] * 9
    assert len(script.requests) == 3


def test_the_money_of_the_month_is_for_the_whole_service(serve, router, database_url):
    router.answers = [
        Answer([called("find_tasks", "{}", "call-1")], cost=0.95),
        Answer([words("В новом месяце")]),
    ]
    service = serve(tools=[FIND_TASKS], limits=Limits(monthly_budget=Decimal(1)))
    chat = service.chat()
    chat.say("Найди")
    limit, again = refused(service.chat().ask(message("Привет")))
    now = datetime.now(ALMATY)
    after = (now.replace(day=1) + timedelta(days=32)).replace(day=1)
    assert limit == "monthly_budget"
    assert again == after.replace(hour=0, minute=0, second=0, microsecond=0)
    # Results are no messages, but they cost as much. They can be sent again later.
    found = results(call_1="одна")
    assert refused(chat.ask(found))[0] == "monthly_budget"

    engine = create_engine(database_url)
    with engine.begin() as db:
        db.execute(
            text(
                "UPDATE model_requests SET created_at = created_at - interval '32 days'"
            )
        )
    engine.dispose()
    assert text_of(list(read_events(chat.ask(found)))) == "В новом месяце"


def test_what_goes_beside_the_message_counts_for_the_price(serve, router):
    router.answers = [Answer([words("Да")])]
    service = serve(limits=Limits(monthly_budget=Decimal("0.2")))
    named = [{"id": str(uuid4()), "name": "Проект " * 25} for _ in range(1000)]
    context = {"today": "2026-12-31", "time": "10:00", "time_zone": None, "labels": []}
    many = service.chat().ask(message("Да?", context={**context, "projects": named}))
    assert refused(many)[0] == "monthly_budget"
    few = service.chat().ask(message("Да?", context={**context, "projects": named[:1]}))
    assert text_of(list(read_events(few))) == "Да"


def test_requests_at_the_same_time_do_not_spend_the_same_money(serve, router):
    gate = Gate()
    router.answers = [Answer([gate, words("Ответ")], cost=0.001)] * 12
    # Each one can cost up to seven cents or so.
    service = serve(limits=Limits(monthly_budget=Decimal("0.25")))
    chats = [service.chat() for _ in range(12)]

    def ask(chat):
        with chat.asking(message("Раз")) as response:
            if response.status_code == 429:
                response.read()
                # Not the next month: the money is only held.
                assert refused(response)[1] < datetime.now(ALMATY) + timedelta(hours=1)
                return 429
            gate.wait(10)
            return response.status_code

    with ThreadPoolExecutor(12) as pool:
        asked = [pool.submit(ask, chat) for chat in chats]
        until(lambda: sum(one.done() for one in asked) + len(router.asked) >= 12)
        answered = len(router.asked)
        gate.set()
        statuses = [one.result() for one in asked]
    assert 1 <= answered <= 4
    assert statuses.count(200) == answered
    # What they did not cost in the end is free again.
    for chat in chats:
        if chat.request("GET").status_code == 200:
            chat.wait_for("completed")
    assert chats[0].ask(message("Два")).status_code == 200


def test_after_eight_calls_the_model_answers_with_what_it_has(serve):
    calls = [[call("find_tasks", "{}", f"call-{n}")] for n in range(1, 9)]
    script = Script(*calls, ["Нашёл не всё."], [call("find_tasks", "{}", "call-9")])
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    chat.say("Найди")
    for number in range(1, 8):
        events = read_events(chat.ask(results(**{f"call_{number}": "одна"})))
        assert "tool-input-available" in types_of(list(events))
    assert "tool_choice" not in script.settings[-1]
    last = list(read_events(chat.ask(results(call_8="одна"))))
    assert script.settings[-1]["tool_choice"] == "none"
    assert "предложи продолжить" in script.instructions[-1]
    assert text_of(last) == "Нашёл не всё."
    assert chat.read()["last_reply"]["status"] == "completed"
    # The next message has eight calls of its own.
    assert "tool-input-available" in types_of(chat.say("Продолжай"))
    assert "tool_choice" not in script.settings[-1]


def test_calls_beyond_eight_in_one_answer_are_dropped(serve):
    many = [
        {n: step}
        for n in range(1, 11)
        for step in call("find_tasks", "{}", f"call-{n}").values()
    ]
    script = Script(many, ["Готово"])
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    events = chat.say("Найди десять")
    shown = [c for _, c in events if isinstance(c, dict) and "toolCallId" in c]
    kept = [f"call-{n}" for n in range(1, 9)]
    assert sorted({chunk["toolCallId"] for chunk in shown}) == kept
    parts = chat.read()["messages"][-1]["parts"]
    assert [part["toolCallId"] for part in parts if "toolCallId" in part] == kept
    given = results(**{f"call_{n}": "одна" for n in range(1, 9)})
    assert text_of(list(read_events(chat.ask(given)))) == "Готово"


def test_a_model_that_only_asks_for_more_does_not_end_the_reply_without_a_word(serve):
    calls = [[call("find_tasks", "{}", f"call-{n}")] for n in range(1, 8)]
    # The eighth names no function, and the model corrects itself with one more call.
    script = Script(
        *calls,
        [call("no_such", "{}", "call-8")],
        [call("find_tasks", "{}", "call-9")],
        ["Продолжаю"],
    )
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    chat.say("Найди")
    for number in range(1, 7):
        chat.ask(results(**{f"call_{number}": "одна"}))
    last = list(read_events(chat.ask(results(call_7="одна"))))
    assert "Напишите «продолжай»" in text_of(last)
    assert types_of(last)[-2:] == ["finish", "[DONE]"]
    assert "Напишите «продолжай»" in chat.texts()[-1][1]
    assert text_of(chat.say("Продолжай")) == "Продолжаю"


def test_a_long_chat_goes_on_with_its_last_messages(serve, monkeypatch):
    monkeypatch.setattr(history, "LONGEST_HISTORY", 20_000)
    script = Script(
        [call("find_tasks", "{}", "call-1")],
        ["Нашёл давно"],
        *[[f"Ответ {n}"] for n in range(8)],
        [call("find_tasks", "{}", "call-2")],
        ["Конец"],
    )
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    chat.say("Найди")
    chat.ask(results(call_1="длинный результат " * 500))
    chat.say("Первый вопрос")
    # The old result is the first to go, and the rest of its turn stays.
    shown = script.shown()
    assert shown[0] == ("user", "Найди") and shown[-1] == ("user", "Первый вопрос")
    for n in range(1, 8):
        chat.say(f"{n} " + "длинный вопрос " * 200)
    said = [content for kind, content in script.shown() if kind == "user"]
    assert "Найди" not in said and said[-1].startswith("7 ")
    assert 1 < len(said) < 9
    assert len(str(script.shown())) < 20_000
    # The person still sees everything.
    assert len(chat.texts()) == 2 * 9

    chat.say("Найди снова")
    chat.ask(results(call_2="ещё один результат " * 5_000))
    [cut] = [content for kind, content in script.shown() if kind == "result"]
    assert cut.startswith("ещё один результат") and cut.endswith("[сокращено]")
    assert len(cut) <= 20_100
    assert ("user", "Найди снова") in script.shown()
    assert chat.texts()[-1] == ("assistant", "Конец")


def test_a_message_over_the_limit_leaves_the_card_it_would_close(serve):
    script = Script([call("find_tasks", "{}", "call-1")], ["Готово"])
    chat = serve(
        model=script.model, tools=[FIND_TASKS], limits=Limits(daily_messages=1)
    ).chat()
    chat.say("Найди")
    refused(chat.ask(message("И что?", tool_results=results_of(call_1="одна"))))
    assert chat.read()["messages"][-1]["parts"][-1]["state"] == "input-available"
    # The decision itself is no message.
    assert text_of(list(read_events(chat.ask(results(call_1="одна"))))) == "Готово"
