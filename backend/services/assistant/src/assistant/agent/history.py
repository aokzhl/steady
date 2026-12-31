"""The messages of a chat, as the model is shown them and as the client shows them."""

from collections.abc import Collection, Sequence
from dataclasses import replace

from pydantic_ai import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    ThinkingPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
)

from assistant.llm.length import length_of


def pending_calls(history: Sequence[ModelMessage]) -> dict[str, ToolCallPart]:
    """The calls at the end of the history whose results the model is still waiting for, by their ids."""
    pending: dict[str, ToolCallPart] = {}
    for message in history:
        if isinstance(message, ModelResponse):
            pending = {
                part.tool_call_id: part
                for part in message.parts
                if isinstance(part, ToolCallPart)
            }
            continue
        for part in message.parts:
            if isinstance(part, ToolReturnPart):
                pending.pop(part.tool_call_id, None)
            else:
                # The person has written instead of answering the calls.
                pending = {}
    return pending


def call_ids(history: Sequence[ModelMessage]) -> set[str]:
    return {
        part.tool_call_id
        for message in history
        if isinstance(message, ModelResponse)
        for part in message.parts
        if isinstance(part, ToolCallPart)
    }


def results_in(history: Sequence[ModelMessage]) -> dict[str, ToolReturnPart]:
    """The results the model has been given, by the ids of their calls."""
    return {
        part.tool_call_id: part
        for message in history
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, ToolReturnPart)
    }


def without_pending_calls(added: Sequence[ModelMessage]) -> list[ModelMessage]:
    """What a stopped reply leaves: nobody carries out its last calls, and they may be half written.

    So may be the thought before them, which no model takes back unfinished.
    """
    left = list(added)
    if left and isinstance(last := left[-1], ModelResponse):
        parts = [part for part in last.parts if not isinstance(part, ThinkingPart)]
        left[-1] = replace(last, parts=parts)
    return without_calls(left, pending_calls(left))


def without_calls(
    added: Sequence[ModelMessage], ids: Collection[str]
) -> list[ModelMessage]:
    """Without the calls and what they have been given."""
    kept: list[ModelMessage] = []
    for message in added:
        parts = [
            part
            for part in message.parts
            if not (
                isinstance(part, ToolCallPart | ToolReturnPart)
                and part.tool_call_id in ids
            )
        ]
        message = replace(message, parts=parts)
        if message.parts:
            kept.append(message)
    return kept


def is_asked(message: ModelMessage) -> bool:
    return isinstance(message, ModelRequest) and any(
        isinstance(part, UserPromptPart) for part in message.parts
    )


def calls_since_message(history: Sequence[ModelMessage]) -> int:
    """How many functions the model has called to answer the last message of the person."""
    calls = 0
    for message in history:
        if is_asked(message):
            calls = 0
        elif isinstance(message, ModelResponse):
            calls += sum(isinstance(part, ToolCallPart) for part in message.parts)
    return calls


LONGEST_HISTORY = 100_000
"""Characters of messages that the model is shown: some thirty thousand tokens of Russian."""
CUT = "… [сокращено]"


def shortened(history: Sequence[ModelMessage]) -> list[ModelMessage]:
    """What the model is shown of a long chat: the last message with all that belongs to it, and before it as
    many whole turns as there is room for. The database keeps everything.

    An older turn gives up the results of its functions first: they are long, and the answer tells what they said.
    """
    room = LONGEST_HISTORY
    turns: list[list[ModelMessage]] = []
    for message in history:
        if is_asked(message) or not turns:
            turns.append([])
        turns[-1].append(message)
    if not turns:
        return []
    kept = _with_results_cut(turns.pop(), room)
    room -= length_of(kept)
    while turns:
        turn = turns.pop()
        if length_of(turn) > room:
            turn = _with_results_cut(turn, 0)
        room -= length_of(turn)
        if room < 0:
            break
        kept = [*turn, *kept]
    return kept


def _with_results_cut(turn: list[ModelMessage], room: int) -> list[ModelMessage]:
    """The turn with its results in equal shares of the room, if it does not fit whole."""
    if length_of(turn) <= room:
        return turn
    results = sum(
        isinstance(part, ToolReturnPart) for message in turn for part in message.parts
    )
    share = room // max(results, 1)

    def cut(part: ToolReturnPart) -> ToolReturnPart:
        text = part.model_response_str()
        if len(text) <= share:
            return part
        return replace(part, content=text[:share] + CUT)

    return [
        replace(
            message,
            parts=[
                cut(part) if isinstance(part, ToolReturnPart) else part
                for part in message.parts
            ],
        )
        if isinstance(message, ModelRequest)
        else message
        for message in turn
    ]
