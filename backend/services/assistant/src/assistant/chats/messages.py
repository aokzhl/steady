"""The messages of a chat, as they are stored and as the client shows them."""

from collections.abc import Mapping, Sequence
from dataclasses import replace
from typing import Literal

from pydantic import JsonValue
from pydantic_ai import (
    ModelMessage,
    ModelMessagesTypeAdapter,
    ModelRequest,
    ModelResponse,
    ToolReturnPart,
)
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.agent.history import results_in
from assistant.chats import repository

StoredMessages = list[tuple[Row, list[ModelMessage]]]
"""Each group of messages with the reply that added it."""


async def store_messages(
    db: AsyncConnection, chat_key: int, reply_key: int, added: Sequence[ModelMessage]
) -> None:
    await repository.add_messages(db, chat_key, reply_key, _payload(added))


def _payload(added: Sequence[ModelMessage]) -> str:
    return ModelMessagesTypeAdapter.dump_json(list(added)).decode()


async def stored_messages(db: AsyncConnection, chat_key: int) -> StoredMessages:
    """The messages of the chat in their order, each group with the reply that added it."""
    rows = await repository.messages_of_chat(db, chat_key)
    return [(row, ModelMessagesTypeAdapter.validate_json(row.payload)) for row in rows]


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
        await repository.change_messages(db, row.group_key, _payload(renewed))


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
        dumped["parts"] = [p for p in dumped["parts"] if p["type"] != "reasoning"]
        if shown and shown[-1]["id"] == dumped["id"]:
            # A reply that goes on after the results of functions writes the same message.
            parts = shown[-1]["parts"]
            assert isinstance(parts, list)
            parts.extend(dumped["parts"])
        else:
            shown.append(dumped)
    return shown
