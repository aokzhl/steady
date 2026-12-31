"""Decides what a request for a reply means: a repeated one, a new turn, or one that does not fit the chat."""

from uuid import UUID

from pydantic import (
    JsonValue,
)
from pydantic_ai import ModelMessage, ModelRequest, ToolCallPart
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from sqlalchemy import Row, delete, exists, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.agent.context import data_for, instructions_for
from assistant.agent.history import (
    call_ids,
    pending_calls,
    results_in,
    shortened,
)
from assistant.chats.messages import change_results, store_messages, stored_messages
from assistant.chats.past_chats import title_of
from assistant.chats.replies import Turn, lease_end
from assistant.chats.schemas import Conflict, ReplyRequest, ToolResult
from assistant.chats.tables import chats, messages, replies
from assistant.consent.service import ConsentText, require_access
from assistant.llm.length import length_of
from assistant.spending.service import Spending
from assistant.tools.notes import SEARCH_NOTES

NOT_CARRIED_OUT: JsonValue = {"status": "cancelled", "closed_by_message": True}
"""The result of a call the person has written past, unless the client gives another one."""
ANSWERED: JsonValue = {"status": "answered_by_message"}
"""The result of a question with choices: the message that closes it is the answer."""


class DoesNotFit(Exception):
    """The request contradicts what the chat already holds."""

    def __init__(self, conflict: Conflict):
        self.conflict: Conflict = conflict


async def accept(
    engine: AsyncEngine,
    spending: Spending,
    owner: UUID,
    chat_id: UUID,
    text: ConsentText,
    asked: ReplyRequest,
) -> Row | Turn:
    """Store the request and return the turn to run, or the reply that the same request got before.

    The consent and the limits are looked at in the transaction that stores it (ADR-0016).
    """
    async with engine.begin() as db:
        await require_access(db, owner, text)
        return await _store_request(db, spending, owner, chat_id, asked)


async def _store_request(
    db: AsyncConnection,
    spending: Spending,
    owner: UUID,
    chat_id: UUID,
    asked: ReplyRequest,
) -> Row | Turn:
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
    answered = await _take_results(db, chat_key, asked)
    history = [
        message for _, added in await stored_messages(db, chat_key) for message in added
    ]
    # A new message gives the first model another chance.
    silent = last.silent_model if last and (tries_again or not asked.message) else None
    answer_id = asked.id
    message = asked.message.for_model() if asked.message else None
    if message:
        added = VercelAIAdapter.load_messages([message])
    else:
        added = [answered]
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
                silent_model=silent,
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
    told = (instructions_for(asked.context) or "") + (data_for(asked.context) or "")
    characters = length_of(shown) + len(told)
    model_request = await spending.reserve(db, owner, reply_key, characters, silent)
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
        context=asked.context,
        call_ids=call_ids(history),
        model_request=model_request,
        silent_model=silent,
    )


async def _take_results(
    db: AsyncConnection, chat_key: int, asked: ReplyRequest
) -> ModelMessage:
    """Put the given results into the chat: of the calls the model has made, and under their names.

    With a message the open calls get theirs at once, as part of the reply that has made them, so that they
    stay when the reply to the message is tried again. Without one the results are returned instead: they
    are what the new reply goes on from.
    """
    stored = await stored_messages(db, chat_key)
    history = [message for _, added in stored for message in added]
    pending, answered = pending_calls(history), results_in(history)
    given = {result.tool_call_id: result for result in asked.tool_results or []}
    # What the service has found itself is not for a client to change.
    of_client = {
        call_id
        for call_id, result in answered.items()
        if result.tool_name != SEARCH_NOTES
    }
    unasked = given.keys() - pending.keys() - of_client
    missing = pending.keys() - given.keys()
    if unasked or (asked.message is None and (missing or not pending)):
        raise DoesNotFit("tool_results_not_requested")
    await change_results(
        db,
        stored,
        {
            call_id: result.answers(answered[call_id])
            for call_id, result in given.items()
            if call_id not in pending
        },
    )
    closed = ModelRequest(
        parts=[
            given.get(call_id, _closed_by_message(call)).answers(call)
            for call_id, call in pending.items()
        ]
    )
    if asked.message and pending:
        await store_messages(db, chat_key, stored[-1][0].key, [closed])
    return closed


def _closed_by_message(call: ToolCallPart) -> ToolResult:
    output = ANSWERED if call.tool_name == "ask_choice" else NOT_CARRIED_OUT
    return ToolResult(tool_call_id=call.tool_call_id, output=output)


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
