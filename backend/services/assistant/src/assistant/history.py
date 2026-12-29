"""The messages of a chat, as the model is shown them and as the client shows them."""

from collections.abc import Mapping, Sequence
from dataclasses import replace
from typing import Literal

from pydantic import JsonValue
from pydantic_ai import (
    ModelMessage,
    ModelMessagesTypeAdapter,
    ModelRequest,
    ModelResponse,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from sqlalchemy import Row, insert, select, update
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.tables import messages, replies


async def store_messages(
    db: AsyncConnection, chat_key: int, reply_key: int, added: Sequence[ModelMessage]
) -> None:
    await db.execute(
        insert(messages).values(
            chat_key=chat_key, reply_key=reply_key, payload=_payload(added)
        )
    )


def _payload(added: Sequence[ModelMessage]) -> str:
    return ModelMessagesTypeAdapter.dump_json(list(added)).decode()


async def stored_messages(
    db: AsyncConnection, chat_key: int
) -> list[tuple[Row, list[ModelMessage]]]:
    """The messages of the chat in their order, each group with the reply that added it."""
    rows = await db.execute(
        select(replies, messages.c.key.label("group_key"), messages.c.payload)
        .join(messages, messages.c.reply_key == replies.c.key)
        .where(messages.c.chat_key == chat_key)
        .order_by(messages.c.key)
    )
    return [(row, ModelMessagesTypeAdapter.validate_json(row.payload)) for row in rows]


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


def results_in(history: Sequence[ModelMessage]) -> dict[str, ToolReturnPart]:
    """The results the model has been given, by the ids of their calls."""
    return {
        part.tool_call_id: part
        for message in history
        if isinstance(message, ModelRequest)
        for part in message.parts
        if isinstance(part, ToolReturnPart)
    }


async def change_results(
    db: AsyncConnection,
    stored: Sequence[tuple[Row, list[ModelMessage]]],
    changed: Mapping[str, ToolReturnPart],
) -> None:
    """Give calls other results than the ones they have."""
    for row, added in stored:
        if not results_in(added).keys() & changed.keys():
            continue
        renewed = [
            replace(
                message,
                parts=[
                    changed.get(part.tool_call_id, part)
                    if isinstance(part, ToolReturnPart)
                    else part
                    for part in message.parts
                ],
            )
            if isinstance(message, ModelRequest)
            else message
            for message in added
        ]
        await db.execute(
            update(messages)
            .where(messages.c.key == row.group_key)
            .values(payload=_payload(renewed))
        )


def without_pending_calls(added: Sequence[ModelMessage]) -> list[ModelMessage]:
    """What a stopped reply leaves: nobody carries out its last calls, and they may be half written."""
    pending = pending_calls(added)
    kept: list[ModelMessage] = []
    for message in added:
        if isinstance(message, ModelResponse):
            parts = [
                part
                for part in message.parts
                if not (isinstance(part, ToolCallPart) and part.tool_call_id in pending)
            ]
            message = replace(message, parts=parts)
        if message.parts:
            kept.append(message)
    return kept


def shown_messages(
    stored: Sequence[tuple[Row, list[ModelMessage]]],
) -> list[dict[str, JsonValue]]:
    """The history as the `UIMessage[]` that the AI SDK builds from the streams of its replies."""
    authors = {str(reply.id): reply for reply, _ in stored}
    history = [
        replace(message, run_id=str(reply.id))
        for reply, added in stored
        for message in added
    ]

    def message_id(
        message: ModelRequest | ModelResponse,
        role: Literal["system", "user", "assistant"],
        index: int,
    ) -> str:
        reply = authors[message.run_id or ""]
        if role == "assistant":
            return str(reply.answer_id)
        return reply.message_id or f"{reply.id}-{index}"

    shown: list[dict[str, JsonValue]] = []
    # From version 6 on it takes a call without a result for one that waits for a permission. Here
    # it waits for the client to carry it out, which only the format of version 5 can say.
    for message in VercelAIAdapter.dump_messages(
        history, generate_message_id=message_id, sdk_version=5
    ):
        dumped = message.model_dump(mode="json", by_alias=True)
        if shown and shown[-1]["id"] == dumped["id"]:
            # A reply that goes on after the results of functions writes the same message.
            parts = shown[-1]["parts"]
            assert isinstance(parts, list)
            parts.extend(dumped["parts"])
        else:
            shown.append(dumped)
    return shown
