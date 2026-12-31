"""What the endpoints of the chats get, and the refusals: once an endpoint streams, its status is already sent."""

from collections.abc import AsyncGenerator
from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException
from sqlalchemy import Row

from assistant.agent.dependencies import SharedAgent
from assistant.chats.replies import Replies, Turn, reply_of
from assistant.chats.schemas import ReplyRequest
from assistant.chats.turns import DoesNotFit, accept
from assistant.consent.dependencies import ShownText
from assistant.consent.service import AccessDenied
from assistant.core.auth import Owner
from assistant.core.database import Database
from assistant.core.http import NO_STORE
from assistant.note_search.dependencies import SearchService
from assistant.spending.dependencies import SpendingService


async def shared_replies(
    engine: Database,
    spending: SpendingService,
    agent: SharedAgent,
    search: SearchService,
) -> AsyncGenerator[Replies]:
    replies = Replies(engine, agent, spending, search)
    try:
        yield replies
    finally:
        await replies.shut_down()


ReplyService = Annotated[Replies, Depends(shared_replies, scope="lifespan")]


def not_found() -> HTTPException:
    """The same for a number nobody has used and for one of another account."""
    return HTTPException(404, "Not found", headers=NO_STORE)


def events_deleted() -> HTTPException:
    return HTTPException(410, "Events deleted", headers=NO_STORE)


async def requested_reply(
    chat_id: UUID, reply_id: UUID, owner: Owner, engine: Database
) -> Row:
    reply = await reply_of(engine, owner, chat_id, reply_id)
    if reply is None:
        raise not_found()
    return reply


RequestedReply = Annotated[Row, Depends(requested_reply)]


async def accepted_reply(
    chat_id: UUID,
    asked: ReplyRequest,
    owner: Owner,
    engine: Database,
    service: ReplyService,
    spending: SpendingService,
    text: ShownText,
) -> int:
    try:
        accepted = await accept(engine, spending, owner, chat_id, text, asked)
    except AccessDenied as error:
        raise HTTPException(403, error.denial, headers=NO_STORE) from error
    except DoesNotFit as error:
        raise HTTPException(409, error.conflict, headers=NO_STORE) from error
    if isinstance(accepted, Turn):
        service.start(accepted)
        return accepted.reply_key
    if accepted.events_deleted:
        raise events_deleted()
    return accepted.key


AcceptedReply = Annotated[int, Depends(accepted_reply)]


def readable_reply(reply: RequestedReply) -> int:
    if reply.events_deleted:
        raise events_deleted()
    return reply.key


ReadableReply = Annotated[int, Depends(readable_reply)]
