"""The second model answers when the first one cannot. OpenRouter goes on to it by itself after an error; about a
model that only keeps silent the service has to remember."""

import pytest
from openrouter_stub import Answer, called, words
from script import Gate
from service import message, read_events, read_until, results, text_of, types_of, until
from test_openrouter import FIND_TASKS

from assistant import expenses
from assistant.chats import replies

FIRST, SECOND = "somebody/good-model", "another/spare-model"


@pytest.fixture
def spare(router, monkeypatch):
    monkeypatch.setenv("ASSISTANT_FALLBACK_MODEL", SECOND)
    return router


def order(router, request: int = -1) -> list[str]:
    asked = router.asked[request]
    return [asked["model"], *asked.get("models", [])]


def spent(capsys) -> str:
    capsys.readouterr()
    expenses.main()
    return capsys.readouterr().out


def test_every_request_names_both_models_and_the_providers_of_both(serve, spare):
    spare.answers = [Answer([words("Да")])]
    serve().chat().say("Привет")
    assert order(spare) == [FIRST, SECOND]
    provider = spare.asked[0]["provider"]
    assert provider["only"] == ["mistral", "cohere"]
    assert (provider["zdr"], provider["data_collection"]) == (True, "deny")


def test_without_a_second_model_the_first_is_alone(serve, router):
    router.answers = [Answer([words("Да")])]
    serve().chat().say("Привет")
    assert order(router) == [FIRST]
    assert router.asked[0]["provider"]["only"] == ["mistral"]


@pytest.mark.parametrize("status", [429, 502, 503])
def test_the_second_answers_and_is_paid_for_when_the_first_fails(
    serve, spare, capsys, status
):
    spare.down = {FIRST: status}
    spare.answers = [Answer([words("Отвечаю")], cost=0.002)]
    chat = serve().chat()
    assert text_of(chat.say("Привет")) == "Отвечаю"
    assert chat.read()["last_reply"]["status"] == "completed"
    # The money is of the model that has answered.
    assert f"{SECOND}  запросов: 1  $0.0020" in spent(capsys)


def test_a_chat_goes_on_with_the_other_model_after_calls_and_thoughts(serve, spare):
    thought = {"type": "reasoning.text", "text": "Let me think", "index": 0}
    spare.answers = [
        Answer(
            [{"reasoning_details": [thought]}, called("find_tasks", "{}", "call-1")]
        ),
        Answer([words("Нашёл")]),
        Answer([words("И снова я")]),
    ]
    chat = serve(tools=[FIND_TASKS]).chat()
    chat.say("Найди")
    spare.down = {FIRST: 503}
    chat.ask(results(call_1="одна"))
    assert chat.texts()[-1] == ("assistant", "Нашёл")
    told = spare.asked[1]["messages"]
    assert [each["role"] for each in told if each["role"] != "system"] == [
        *("user", "assistant", "tool"),
    ]
    assert told[-1]["content"] == "одна"
    # It gets the thought as well: some models do not go on without their own.
    assert "Let me think" in str(told)
    # Then the first one is back, with what the second has said.
    spare.down = {}
    assert text_of(chat.say("Ещё")) == "И снова я"
    assert "Нашёл" in str(spare.asked[2]["messages"])


def test_when_both_are_down_the_person_can_try_again(serve, spare):
    spare.down = {FIRST: 503, SECOND: 502}
    spare.answers = [Answer([]), Answer([words("Да")])]
    chat = serve().chat()
    asked = message("Привет")
    chat.ask(asked)
    assert chat.read()["last_reply"]["status"] == "interrupted"
    spare.down = {}
    chat.ask(message("Привет", asked["message"]["id"]))
    assert chat.texts() == [("user", "Привет"), ("assistant", "Да")]
    # Nobody was silent, so the first one is asked first again.
    assert order(spare) == [FIRST, SECOND]


def test_the_cost_of_the_second_is_its_own_also_when_it_comes_later(
    serve, spare, capsys
):
    spare.down = {FIRST: 503}
    spare.answers = [Answer([words("Начало "), Gate()])]
    chat = serve().chat()
    asked = message("Расскажи")
    with chat.asking(asked) as response:
        read_until(read_events(response), "Начало")
        chat.stop(asked["id"])
    spare.generations["gen-1"] = 0.0033
    until(lambda: f"{SECOND}  запросов: 1  $0.0033" in spent(capsys))
    assert FIRST not in spent(capsys)


@pytest.fixture
def short_patience(monkeypatch):
    monkeypatch.setattr(replies, "FIRST_WORD_TIMEOUT", 0.3)


def test_after_a_silent_model_another_try_goes_to_the_second_at_once(
    serve, spare, short_patience, capsys
):
    spare.answers = [
        Answer([Gate()]),
        Answer([called("find_tasks", "{}", "call-1")]),
        Answer([words("Нашёл")]),
        Answer([words("Да")]),
    ]
    chat = serve(tools=[FIND_TASKS]).chat()
    asked = message("Найди")
    chat.ask(asked)
    assert chat.read()["last_reply"]["status"] == "interrupted"
    chat.ask(message("Найди", asked["message"]["id"]))
    assert order(spare) == [SECOND, FIRST]
    # The rest of the same answer as well, or each step would wait for the silent one.
    chat.ask(results(call_1="одна"))
    assert order(spare) == [SECOND, FIRST]
    assert chat.texts()[-1] == ("assistant", "Нашёл")
    # The next message begins with the first one again.
    chat.say("Ещё")
    assert order(spare) == [FIRST, SECOND]
    # What the silent request has cost is asked for later, and is of the first.
    spare.generations["gen-1"] = 0.0007
    until(lambda: f"{FIRST}  запросов: 2  $0.0017" in spent(capsys))
    assert f"{SECOND}  запросов: 2  $0.0020" in spent(capsys)


def test_after_two_silent_models_the_first_has_its_turn_again(
    serve, spare, short_patience
):
    spare.answers = [Answer([Gate()]), Answer([Gate()]), Answer([words("Да")])]
    chat = serve().chat()
    asked = message("Привет")["message"]["id"]
    for _ in range(3):
        chat.ask(message("Привет", asked))
    assert [order(spare, n)[0] for n in range(3)] == [FIRST, SECOND, FIRST]
    assert chat.texts()[-1] == ("assistant", "Да")


def test_an_answer_cut_in_the_middle_is_tried_again_as_before(
    serve, spare, monkeypatch
):
    monkeypatch.setattr(replies, "ANSWER_TIMEOUT", 0.4)
    spare.answers = [Answer([words("Начало "), Gate()]), Answer([words("Целиком")])]
    chat = serve().chat()
    assert "error" in types_of(chat.say("Расскажи"))
    said = chat.read()["messages"][0]["id"]
    chat.ask(message("Расскажи", said))
    assert order(spare) == [FIRST, SECOND]
    assert chat.texts()[-1] == ("assistant", "Целиком")
