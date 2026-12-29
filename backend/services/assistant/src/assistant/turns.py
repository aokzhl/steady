"""Decides what a request for a reply means: a repeated one, a new turn, or one that does not fit the chat."""

import hashlib
from typing import Annotated, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    StringConstraints,
    model_validator,
)
from pydantic_ai import DeferredToolResults
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from pydantic_ai.ui.vercel_ai.request_types import TextUIPart, UIMessage
from sqlalchemy import Row, delete, exists, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.history import pending_calls, store_messages, stored_messages
from assistant.replies import LEASE, Turn
from assistant.tables import chats, messages, replies

ShortId = Annotated[
    str, StringConstraints(min_length=1, max_length=128, pattern=r"^[ -~]+$")
]


class HumanMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: ShortId
    text: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            min_length=1,
            max_length=20_000,
            pattern=r"^[^\x00]*$",
        ),
    ]

    def for_model(self) -> UIMessage:
        return UIMessage(id=self.id, role="user", parts=[TextUIPart(text=self.text)])


class ToolResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tool_call_id: ShortId
    output: JsonValue


class ReplyRequest(BaseModel):
    """Either a message of the person or the results of the functions that the last reply has asked for.

    There is no place for a history here: the service keeps it.
    """

    model_config = ConfigDict(extra="forbid")

    id: Annotated[
        UUID,
        Field(
            description="The number of the reply, made up by the client. "
            "A repeated request with it gets the same reply."
        ),
    ]
    message: Annotated[
        HumanMessage | None,
        Field(
            description="To retry a reply that was stopped or interrupted, "
            "send its message again under a new number of the reply."
        ),
    ] = None
    tool_results: Annotated[
        list[ToolResult] | None,
        Field(
            min_length=1,
            max_length=32,
            description="The results of all the functions that the last reply has asked for.",
        ),
    ] = None

    @model_validator(mode="after")
    def one_input(self) -> "ReplyRequest":
        if (self.message is None) == (self.tool_results is None):
            raise ValueError("Expected either a message or tool results")
        return self

    def digest(self) -> str:
        return hashlib.sha256(self.model_dump_json().encode()).hexdigest()


Conflict = Literal[
    "reply_id_reused",
    "reply_in_progress",
    "message_already_answered",
    "tool_results_not_requested",
]


class DoesNotFit(Exception):
    """The request contradicts what the chat already holds."""

    def __init__(self, conflict: Conflict):
        self.conflict: Conflict = conflict


async def accept(
    db: AsyncConnection, owner: UUID, chat_id: UUID, asked: ReplyRequest
) -> Row | Turn:
    """Store the request and return the turn to run, or the reply that the same request got before."""
    await db.execute(
        insert(chats).values(owner_id=owner, id=chat_id).on_conflict_do_nothing()
    )
    # Requests of one chat take their turns here.
    chat_key = (
        await db.execute(
            select(chats.c.key)
            .where(chats.c.owner_id == owner, chats.c.id == chat_id)
            .with_for_update()
        )
    ).scalar_one()
    in_chat = select(replies).where(replies.c.chat_key == chat_key)
    earlier = (await db.execute(in_chat.where(replies.c.id == asked.id))).one_or_none()
    if earlier:
        if earlier.request_digest != asked.digest():
            raise DoesNotFit("reply_id_reused")
        return earlier
    last = (
        await db.execute(in_chat.order_by(replies.c.key.desc()).limit(1))
    ).one_or_none()
    if last and last.status == "running":
        raise DoesNotFit("reply_in_progress")

    replaced = last if last and await _replaces(db, last, asked) else None
    if replaced:
        await db.execute(delete(messages).where(messages.c.reply_key == replaced.key))
    history = [
        message for _, added in await stored_messages(db, chat_key) for message in added
    ]
    answer_id = asked.id
    if asked.tool_results:
        called = [result.tool_call_id for result in asked.tool_results]
        if last is None or sorted(called) != sorted(pending_calls(history)):
            raise DoesNotFit("tool_results_not_requested")
        answer_id = last.answer_id
    reply_key = (
        await db.execute(
            insert(replies)
            .values(
                chat_key=chat_key,
                id=asked.id,
                request_digest=asked.digest(),
                message_id=asked.message.id if asked.message else None,
                answer_id=answer_id,
                alive_until=func.now() + LEASE,
            )
            .returning(replies.c.key)
        )
    ).scalar_one()
    message = asked.message.for_model() if asked.message else None
    if message:
        # Before the reply, so that the message stays whatever happens to the reply.
        await store_messages(
            db, chat_key, reply_key, VercelAIAdapter.load_messages([message])
        )
    return Turn(
        chat_id=chat_id,
        reply_id=asked.id,
        reply_key=reply_key,
        answer_id=answer_id,
        history=history,
        message=message,
        tool_results=DeferredToolResults(
            calls={result.tool_call_id: result.output for result in asked.tool_results}
        )
        if asked.tool_results
        else None,
    )


async def _replaces(db: AsyncConnection, last: Row, asked: ReplyRequest) -> bool:
    """Whether the request tries again what the last reply has not finished."""
    unfinished = last.status != "completed"
    if asked.message is None:
        return unfinished and last.message_id is None
    if unfinished and last.message_id == asked.message.id:
        return True
    answered = await db.scalar(
        select(
            exists().where(
                replies.c.chat_key == last.chat_key,
                replies.c.message_id == asked.message.id,
            )
        )
    )
    if answered:
        raise DoesNotFit("message_already_answered")
    return False
