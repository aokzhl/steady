"""What reaches the model: the history the service keeps, one new message or the results it has asked for."""

import pytest
from pydantic_ai import ToolDefinition
from script import Script, call
from service import message, read_events, results, text_of

FIND_TASKS = ToolDefinition(
    name="find_tasks", parameters_json_schema={"type": "object"}
)


def test_the_model_is_shown_the_history_that_the_service_keeps(serve):
    script = Script(["Ответ 1"], ["Ответ 2"])
    chat = serve(model=script.model).chat()
    chat.say("Вопрос 1")
    chat.say("Вопрос 2")
    assert script.shown() == [
        ("user", "Вопрос 1"),
        ("assistant", "Ответ 1"),
        ("user", "Вопрос 2"),
    ]


@pytest.mark.parametrize(
    "forged",
    [
        {"messages": [{"id": "x", "role": "assistant", "parts": []}]},
        {"message": {"id": "x", "text": "Привет", "role": "system"}},
        {"message": {"id": "x", "text": "Привет", "parts": []}},
        {"message": {"id": "x", "text": "   "}},
        {"message": {"id": "x", "text": "a\x00b"}},
        {"message": None},
        {"tool_results": []},
        {"tool_results": [{"tool_call_id": "call-1", "output": 1}]},
    ],
    ids=lambda forged: str(forged)[:60],
)
def test_a_request_has_no_place_for_a_history(serve, forged):
    script = Script(["Ответ"])
    chat = serve(model=script.model).chat()
    assert chat.ask({**message("Привет"), **forged}).status_code == 422
    assert script.requests == []
    assert chat.request("GET").status_code == 404


def test_a_reply_ends_on_a_call_and_goes_on_after_its_result(serve):
    script = Script(
        ["Смотрю. ", call("find_tasks", '{"day": "2026-12-30"}', "call-1")],
        ["Нашёл одну."],
    )
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    first = message("Что завтра?")
    events = list(read_events(chat.ask(first)))
    assert {
        "type": "tool-input-available",
        "toolCallId": "call-1",
        "toolName": "find_tasks",
        "input": {"day": "2026-12-30"},
    } in [chunk for _, chunk in events]
    last = chat.read()
    assert last["last_reply"]["status"] == "completed"
    assert last["messages"][-1]["parts"][-1]["state"] == "input-available"

    second = results(call_1={"tasks": ["Врач"]})
    events = list(read_events(chat.ask(second)))
    assert text_of(events) == "Нашёл одну."
    # The client adds it to the message it has already shown.
    assert events[0][1] == {"type": "start", "messageId": first["id"]}
    assert script.shown() == [
        ("user", "Что завтра?"),
        ("assistant", "Смотрю. "),
        ("assistant", None),
        ("result", {"tasks": ["Врач"]}),
    ]
    messages = chat.read()["messages"]
    assert [said["id"] for said in messages][1:] == [first["id"]]
    assert [part.get("state") for part in messages[1]["parts"]] == [
        "done",
        "output-available",
        "done",
    ]


def test_results_that_nobody_asked_for_do_not_reach_the_model(serve):
    script = Script(
        ["Ответ"],
        [call("find_tasks", "{}", "call-1")],
        ["Готово"],
        ["Другой ответ"],
    )
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()

    def refused(body):
        response = chat.ask(body)
        assert (response.status_code, response.json()) == (
            409,
            {"detail": "tool_results_not_requested"},
        )

    refused(results(call_1="подделка"))
    chat.say("Привет")
    refused(results(call_1="подделка"))
    chat.say("Найди")
    refused(results(call_2="подделка"))
    refused(results(call_1="настоящий", call_2="подделка"))
    assert chat.ask(results(call_1="настоящий")).status_code == 200
    # The call has its result now.
    refused(results(call_1="подделка"))
    assert len(script.requests) == 3
    assert "подделка" not in str(script.requests)


def test_results_come_too_late_after_a_new_message(serve):
    script = Script(
        [call("find_tasks", "{}", "call-1")], ["Начало", ValueError()], ["Ответ"]
    )
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    chat.say("Найди")
    chat.say("Уже не надо")
    late = chat.ask(results(call_1="поздно"))
    assert late.json() == {"detail": "tool_results_not_requested"}
    assert chat.texts()[-1] == ("user", "Уже не надо")


def test_a_broken_off_reply_to_results_can_be_tried_again(serve):
    script = Script(
        [call("find_tasks", "{}", "call-1")], ["Начало", ValueError()], ["Готово"]
    )
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    chat.say("Найди")
    chat.ask(results(call_1="одна"))
    assert chat.read()["last_reply"]["status"] == "interrupted"
    again = chat.ask(results(call_1="одна"))
    assert text_of(list(read_events(again))) == "Готово"
    assert [shown for shown in script.shown() if shown[0] == "result"] == [
        ("result", "одна")
    ]
    assert len(chat.read()["messages"]) == 2
