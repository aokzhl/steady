"""The ids of calls are unique within a chat, whatever the model gives them."""

import json

import pytest
from pydantic_ai import ToolDefinition
from pydantic_ai.messages import ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import DeltaToolCall
from script import Script, call
from service import message, read_events, results, text_of

FIND_TASKS = ToolDefinition(
    name="find_tasks", parameters_json_schema={"type": "object"}
)


def shown_calls(chat):
    """The id, the arguments and the result of each call, as the chat shows them."""
    return [
        (part["toolCallId"], part["input"], part.get("output"))
        for said in chat.read()["messages"]
        for part in said["parts"]
        if part["type"].startswith("tool-")
    ]


def calls_in(events):
    return [
        chunk["toolCallId"]
        for _, chunk in events
        if isinstance(chunk, dict) and chunk["type"] == "tool-input-available"
    ]


def test_an_id_the_model_repeats_later_in_the_chat_is_another_one(serve):
    script = Script(
        [call("find_tasks", '{"day": 1}', "call-0")],
        ["Первая. ", call("find_tasks", '{"day": 2}', "call-0")],
        ["Вторая"],
        [call("find_tasks", '{"day": 3}', "call-0")],
        ["Третья"],
    )
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    assert calls_in(chat.say("Найди")) == ["call-0"]
    # The client answers the id it was given, and the first call keeps its own result.
    [second] = calls_in(read_events(chat.ask(results(call_0="раз"))))
    assert second == "call-0-2"
    given = [{"tool_call_id": second, "output": "два"}]
    assert (
        text_of(list(read_events(chat.ask({**results(), "tool_results": given}))))
        == "Вторая"
    )
    [third] = calls_in(chat.say("Ещё"))
    chat.ask({**results(), "tool_results": [{"tool_call_id": third, "output": "три"}]})
    assert shown_calls(chat) == [
        ("call-0", {"day": 1}, "раз"),
        ("call-0-2", {"day": 2}, "два"),
        ("call-0-3", {"day": 3}, "три"),
    ]
    # The model sees each result at its own call too.
    parts = [part for said in script.requests[-1] for part in said.parts]
    called = [part.tool_call_id for part in parts if isinstance(part, ToolCallPart)]
    returned = [part.tool_call_id for part in parts if isinstance(part, ToolReturnPart)]
    assert called == returned == ["call-0", "call-0-2", "call-0-3"]


def test_two_calls_of_one_answer_with_one_id_are_two(serve):
    both = {
        place: DeltaToolCall(
            name="find_tasks", json_args=json.dumps({"day": place}), tool_call_id="x"
        )
        for place in range(2)
    }
    script = Script([both], ["Готово"])
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    assert calls_in(chat.say("Найди")) == ["x", "x-2"]
    given = [
        {"tool_call_id": call_id, "output": output}
        for call_id, output in (("x-2", "второй"), ("x", "первый"))
    ]
    chat.ask({**results(), "tool_results": given})
    assert shown_calls(chat) == [
        ("x", {"day": 0}, "первый"),
        ("x-2", {"day": 1}, "второй"),
    ]


@pytest.mark.parametrize("unusable", ["", "вызов", "x" * 200, "a\nb"])
def test_an_id_that_could_not_come_back_is_replaced(serve, unusable):
    script = Script([call("find_tasks", "{}", unusable)], ["Готово"])
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    [call_id] = calls_in(chat.say("Найди"))
    given = [{"tool_call_id": call_id, "output": "одна"}]
    answer = chat.ask(message("И что?", tool_results=given))
    assert answer.status_code == 200
    assert shown_calls(chat) == [(call_id, {}, "одна")]


def test_an_id_of_a_message_the_model_is_not_shown_any_more_is_taken(
    serve, monkeypatch
):
    monkeypatch.setattr("assistant.agent.history.LONGEST_HISTORY", 1)
    script = Script(
        [call("find_tasks", "{}", "call-0")],
        ["Готово"],
        ["Ответ"],
        [call("find_tasks", "{}", "call-0")],
    )
    chat = serve(model=script.model, tools=[FIND_TASKS]).chat()
    chat.say("Найди")
    chat.ask(results(call_0="раз"))
    chat.say("Привет")
    assert calls_in(chat.say("Ещё")) == ["call-0-2"]
