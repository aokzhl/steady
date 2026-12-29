from uuid import uuid4

from script import Gate, Script
from service import message, read_events, read_until, text_of, types_of, until
from sqlalchemy import create_engine, text


def test_a_reply_comes_as_a_stream_of_numbered_events(serve):
    chat = serve(model=Script(["При", "вет"]).model).chat()
    asked = message("Здравствуй", "m1")
    with chat.asking(asked) as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        assert response.headers["x-vercel-ai-ui-message-stream"] == "v1"
        events = list(read_events(response))

    assert [number for number, _ in events] == list(range(1, len(events) + 1))
    assert text_of(events) == "Привет"
    assert events[0][1] == {"type": "start", "messageId": asked["id"]}
    assert types_of(events)[-2:] == ["finish", "[DONE]"]
    assert chat.read()["last_reply"] == {"id": asked["id"], "status": "completed"}
    assert chat.texts() == [("user", "Здравствуй"), ("assistant", "Привет")]
    assert [said["id"] for said in chat.read()["messages"]] == ["m1", asked["id"]]


def test_the_words_come_while_the_model_still_writes(serve):
    gate = Gate()
    chat = serve(model=Script(["Первое. ", gate, "Второе."]).model).chat()
    with chat.asking(message("Расскажи")) as response:
        events = read_events(response)
        read_until(events, "Первое.")
        gate.set()
        assert text_of(list(events)) == "Второе."


def test_a_repeated_request_gets_the_same_reply_without_the_model(serve):
    script = Script(["Один ответ"])
    chat = serve(model=script.model).chat()
    asked = message("Спроси один раз")
    first = list(read_events(chat.ask(asked)))
    assert list(read_events(chat.ask(asked))) == first
    assert len(script.requests) == 1
    assert chat.texts() == [("user", "Спроси один раз"), ("assistant", "Один ответ")]


def test_a_request_repeated_during_the_reply_joins_it(serve):
    gate = Gate()
    script = Script(["Первое. ", gate, "Второе."])
    chat = serve(model=script.model).chat()
    asked = message("Расскажи")
    with chat.asking(asked) as one, chat.asking(asked) as other:
        streams = [read_events(one), read_events(other)]
        begun = [read_until(stream, "Первое.") for stream in streams]
        gate.set()
        whole = [seen + list(rest) for seen, rest in zip(begun, streams, strict=True)]
    assert whole[0] == whole[1]
    assert len(script.requests) == 1


def test_a_number_cannot_be_used_for_another_request(serve):
    script = Script(["Ответ"])
    chat = serve(model=script.model).chat()
    asked = message("Одно")
    chat.ask(asked)
    other = chat.ask({**message("Другое"), "id": asked["id"]})
    assert (other.status_code, other.json()) == (409, {"detail": "reply_id_reused"})
    assert len(script.requests) == 1


def test_the_client_goes_on_from_the_last_number_after_a_lost_connection(serve):
    gate = Gate()
    script = Script(["Первое. ", gate, "Второе."])
    chat = serve(model=script.model).chat()
    asked = message("Расскажи")
    with chat.asking(asked) as response:
        seen = read_until(read_events(response), "Первое.")
    # Nobody listens now, and the model writes on.
    gate.set()
    rest = chat.events(asked["id"], after=seen[-1][0])
    assert [number for number, _ in seen + rest] == list(
        range(1, len(seen) + len(rest) + 1)
    )
    assert text_of(seen + rest) == "Первое. Второе."
    assert chat.events(asked["id"]) == seen + rest
    assert len(script.requests) == 1


def test_a_reply_is_finished_without_any_connection(serve):
    gate = Gate()
    chat = serve(model=Script(["Первое. ", gate, "Второе."]).model).chat()
    asked = message("Расскажи")
    with chat.asking(asked) as response:
        read_until(read_events(response), "Первое.")
    assert chat.read()["last_reply"]["status"] == "running"
    assert chat.texts() == [("user", "Расскажи")]
    gate.set()
    chat.wait_for("completed")
    assert chat.texts()[-1] == ("assistant", "Первое. Второе.")


def test_stop_ends_the_reply_and_keeps_what_is_written(serve):
    script = Script(["Первое. ", Gate(), "Второе."], ["Дальше"])
    chat = serve(model=script.model).chat()
    asked = message("Расскажи")
    with chat.asking(asked) as response:
        events = read_events(response)
        seen = read_until(events, "Первое.")
        assert chat.stop(asked["id"]).status_code == 204
        rest = list(events)
    assert "abort" in types_of(rest)
    assert text_of(seen + rest) == "Первое. "
    assert chat.read()["last_reply"] == {"id": asked["id"], "status": "stopped"}
    assert chat.texts() == [("user", "Расскажи"), ("assistant", "Первое. ")]

    # The reply is over: another stop changes nothing, and the chat goes on from what is written.
    assert chat.stop(asked["id"]).status_code == 204
    assert text_of(chat.say("Продолжай")) == "Дальше"
    assert script.shown() == [
        ("user", "Расскажи"),
        ("assistant", "Первое. "),
        ("user", "Продолжай"),
    ]


def test_stop_before_the_first_word(serve):
    script = Script([Gate()], ["Ответ"])
    chat = serve(model=script.model).chat()
    asked = message("Расскажи")
    with chat.asking(asked) as response:
        events = read_events(response)
        next(events)
        assert chat.stop(asked["id"]).status_code == 204
        list(events)
    assert chat.texts() == [("user", "Расскажи")]
    assert text_of(chat.say("Ещё раз")) == "Ответ"


def test_stop_does_not_change_a_finished_reply(serve):
    chat = serve(model=Script(["Ответ"]).model).chat()
    asked = message("Вопрос")
    events = list(read_events(chat.ask(asked)))
    assert chat.stop(asked["id"]).status_code == 204
    assert chat.read()["last_reply"]["status"] == "completed"
    assert chat.events(asked["id"]) == events


def test_a_failure_of_the_model_interrupts_the_reply_without_its_text(serve):
    script = Script(["Начало", RuntimeError("the key is sk-secret")], ["Ответ"])
    chat = serve(model=script.model).chat()
    asked = message("Вопрос", "m1")
    response = chat.ask(asked)
    assert "sk-secret" not in response.text
    events = list(read_events(response))
    assert {"type": "error", "errorText": "interrupted"} in [c for _, c in events]
    assert chat.read()["last_reply"]["status"] == "interrupted"
    assert chat.texts() == [("user", "Вопрос")]

    # The person tries again: the same message under a new number takes the place of the first one.
    again = chat.ask(message("Вопрос", "m1"))
    assert text_of(list(read_events(again))) == "Ответ"
    assert script.shown() == [("user", "Вопрос")]
    assert chat.texts() == [("user", "Вопрос"), ("assistant", "Ответ")]


def test_an_answered_message_cannot_be_sent_again(serve):
    script = Script(["Первый"], ["Второй"])
    chat = serve(model=script.model).chat()
    for number in ("m1", "m2"):
        assert chat.ask(message("Вопрос", number)).status_code == 200
    for number in ("m1", "m2"):
        again = chat.ask(message("Вопрос", number))
        assert (again.status_code, again.json()) == (
            409,
            {"detail": "message_already_answered"},
        )
    assert len(chat.texts()) == 4


def test_a_chat_writes_one_reply_at_a_time(serve):
    gate = Gate()
    chat = serve(model=Script(["Первое. ", gate], ["Ответ"]).model).chat()
    with chat.asking(message("Раз")) as response:
        events = read_events(response)
        read_until(events, "Первое.")
        early = chat.ask(message("Два"))
        assert (early.status_code, early.json()) == (
            409,
            {"detail": "reply_in_progress"},
        )
        gate.set()
        list(events)
    # Whoever has read the last event can go on at once.
    assert text_of(chat.say("Два")) == "Ответ"


def test_events_are_deleted_a_day_after_the_reply_and_messages_stay(
    serve, database_url
):
    chats = [serve(model=Script(["Ответ"]).model).chat() for _ in range(2)]
    asked = [message("Вопрос") for _ in chats]
    for chat, question in zip(chats, asked, strict=True):
        chat.ask(question)
    engine = create_engine(database_url)
    with engine.begin() as db:
        for hours, question in zip((25, 23), asked, strict=True):
            db.execute(
                text(
                    "UPDATE replies SET finished_at = now() - make_interval(hours => :hours)"
                    " WHERE id = :id"
                ),
                {"hours": hours, "id": question["id"]},
            )
    engine.dispose()
    # Every start deletes the old events at once.
    http = serve().http
    old, recent = chats
    old.http = recent.http = http
    until(
        lambda: (
            old.request("GET", f"/replies/{asked[0]['id']}/events").status_code == 410
        )
    )
    assert text_of(recent.events(asked[1]["id"])) == "Ответ"
    assert old.ask(asked[0]).status_code == 410
    assert old.texts() == [("user", "Вопрос"), ("assistant", "Ответ")]


def test_unknown_numbers_are_refused(serve):
    chat = serve().chat()
    chat.say("Привет")
    for response in (
        chat.request("GET", f"/replies/{uuid4()}/events"),
        chat.stop(str(uuid4())),
    ):
        assert (response.status_code, response.json()) == (404, {"detail": "Not found"})
