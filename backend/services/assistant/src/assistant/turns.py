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
from pydantic_ai import ModelMessage, ModelRequest, ToolReturnPart
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from pydantic_ai.ui.vercel_ai.request_types import TextUIPart, UIMessage
from sqlalchemy import Row, delete, exists, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.history import (
    length_of,
    pending_calls,
    shortened,
    store_messages,
    stored_messages,
)
from assistant.past_chats import title_of
from assistant.replies import Turn, lease_end
from assistant.spending import Spending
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
            description="The id of the reply, made up by the client. "
            "A repeated request with it gets the same reply."
        ),
    ]
    message: Annotated[
        HumanMessage | None,
        Field(
            description="To retry a reply that was stopped or interrupted, "
            "send its message again under a new id of the reply."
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
    "chat_deleted",
]


class DoesNotFit(Exception):
    """The request contradicts what the chat already holds."""

    def __init__(self, conflict: Conflict):
        self.conflict: Conflict = conflict


async def accept(
    db: AsyncConnection,
    spending: Spending,
    owner: UUID,
    chat_id: UUID,
    asked: ReplyRequest,
) -> Row | Turn:
    """Store the request and return the turn to run, or the reply that the same request got before."""
    await db.execute(
        insert(chats)
        .values(
            owner_id=owner,
            id=chat_id,
            title=title_of(asked.message.text if asked.message else ""),
        )
        .on_conflict_do_nothing()
    )
    # Requests of one chat take their turns here.
    chat_key, deleted_at = (
        await db.execute(
            select(chats.c.key, chats.c.deleted_at)
            .where(chats.c.owner_id == owner, chats.c.id == chat_id)
            .with_for_update()
        )
    ).one()
    if deleted_at:
        raise DoesNotFit("chat_deleted")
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

    tries_again = bool(last and _tries_again(last, asked))
    if last and tries_again:
        # The new reply takes the place of the one that broke off.
        await db.execute(delete(messages).where(messages.c.reply_key == last.key))
    elif asked.message and await _has_message(db, chat_key, asked.message.id):
        raise DoesNotFit("message_already_answered")
    history = [
        message for _, added in await stored_messages(db, chat_key) for message in added
    ]
    answer_id = asked.id
    message = asked.message.for_model() if asked.message else None
    if message:
        added = VercelAIAdapter.load_messages([message])
    else:
        added = [requested_results(history, asked.tool_results or [])]
        assert last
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
                alive_until=lease_end(),
            )
            .returning(replies.c.key)
        )
    ).scalar_one()
    if message:
        await db.execute(
            update(chats)
            .where(chats.c.key == chat_key)
            .values(last_message_at=func.now())
        )
    # Before the reply, so that they stay whatever happens to the reply.
    await store_messages(db, chat_key, reply_key, added)
    shown = shortened([*history, *added])
    # The month first: when both are over, it is the one that lasts.
    model_request = await spending.reserve(db, owner, reply_key, length_of(shown))
    # Another try for a reply that broke off is not a new message; one after «Стоп» was the person's choice.
    if message and not (last and tries_again and last.status == "interrupted"):
        await spending.count_message(db, owner)
    return Turn(
        owner=owner,
        chat_id=chat_id,
        reply_id=asked.id,
        reply_key=reply_key,
        answer_id=answer_id,
        # The model goes on from the results as from any history, while the adapter adds the message.
        history=shown[: -len(added)] if message else shown,
        message=message,
        model_request=model_request,
    )


def requested_results(
    history: list[ModelMessage], given: list[ToolResult]
) -> ModelMessage:
    """The results as the model is shown them: of the calls it has made, and under their names."""
    pending = pending_calls(history)
    if sorted(result.tool_call_id for result in given) != sorted(pending):
        raise DoesNotFit("tool_results_not_requested")
    return ModelRequest(
        parts=[
            ToolReturnPart(
                tool_name=pending[result.tool_call_id].tool_name,
                content=result.output,
                tool_call_id=result.tool_call_id,
            )
            for result in given
        ]
    )


def _tries_again(last: Row, asked: ReplyRequest) -> bool:
    """Whether the request repeats what the last reply has not finished answering."""
    if last.status == "completed":
        return False
    return last.message_id == (asked.message.id if asked.message else None)


async def _has_message(db: AsyncConnection, chat_key: int, message_id: str) -> bool:
    return bool(
        await db.scalar(
            select(
                exists().where(
                    replies.c.chat_key == chat_key, replies.c.message_id == message_id
                )
            )
        )
    )
