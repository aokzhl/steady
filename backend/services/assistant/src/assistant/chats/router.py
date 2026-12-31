"""The chats of an account: a message or the results of functions come in, a numbered stream goes out."""

from collections.abc import AsyncIterator
from datetime import UTC
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse
from fastapi.sse import EventSourceResponse, ServerSentEvent
from sqlalchemy import select

from assistant.chats.dependencies import (
    AcceptedReply,
    ReadableReply,
    ReplyService,
    RequestedReply,
    not_found,
)
from assistant.chats.messages import shown_messages, stored_messages
from assistant.chats.past_chats import chats_of, delete_chats
from assistant.chats.schemas import (
    Chat,
    ConflictDetail,
    DenialDetail,
    LastReply,
    LimitDetail,
    PastChat,
    PastChats,
)
from assistant.chats.tables import chats, replies
from assistant.core.auth import Owner, verified_owner
from assistant.core.database import Database
from assistant.core.http import NO_STORE, UNAUTHORIZED, ErrorDetail, refusal
from assistant.spending.service import LimitReached

router = APIRouter(
    prefix="/chats",
    dependencies=[Depends(verified_owner)],
    responses=UNAUTHORIZED,
)


NOT_FOUND = refusal(404, ErrorDetail, "The account has none")
GONE = refusal(
    410,
    ErrorDetail,
    "The events are deleted a day after the reply; the messages of the chat stay",
)


async def refuse_over_limit(_: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, LimitReached)
    detail = LimitDetail(
        detail=error.limit, answers_again_at=error.answers_again_at.astimezone(UTC)
    )
    return JSONResponse(detail.model_dump(mode="json"), 429, headers=NO_STORE)


def stream_headers(response: Response) -> None:
    response.headers["x-vercel-ai-ui-message-stream"] = "v1"


async def numbered(
    events: AsyncIterator[tuple[int, str]],
) -> AsyncIterator[ServerSentEvent]:
    async for number, data in events:
        yield ServerSentEvent(id=str(number), raw_data=data)


@router.post(
    "/{chat_id}/replies",
    operation_id="startReply",
    response_class=EventSourceResponse,
    dependencies=[Depends(stream_headers)],
    responses={
        **refusal(403, DenialDetail, "The account may not use the model"),
        **refusal(409, ConflictDetail, "The request does not fit the chat"),
        **GONE,
        **refusal(
            429, LimitDetail, "The messages of the day or the month's money are used up"
        ),
    },
)
async def start_reply(
    reply_key: AcceptedReply, service: ReplyService
) -> AsyncIterator[ServerSentEvent]:
    """Ask for a reply and read its events: chunks of the AI SDK 7, numbered in `id` from 1.

    A chat begins with its first message; the client makes up its id.
    """
    async for event in numbered(service.follow(reply_key, 0)):
        yield event


@router.get(
    "/{chat_id}/replies/{reply_id}/events",
    operation_id="readReplyEvents",
    response_class=EventSourceResponse,
    dependencies=[Depends(stream_headers)],
    responses={**NOT_FOUND, **GONE},
)
async def read_reply_events(
    reply_key: ReadableReply,
    service: ReplyService,
    after: Annotated[
        int, Query(ge=0, description="The number of the last event the client has")
    ] = 0,
) -> AsyncIterator[ServerSentEvent]:
    """Go on reading a reply after a lost connection."""
    async for event in numbered(service.follow(reply_key, after)):
        yield event


@router.post(
    "/{chat_id}/replies/{reply_id}/stop",
    operation_id="stopReply",
    status_code=204,
    responses=NOT_FOUND,
)
async def stop_reply(reply: RequestedReply, service: ReplyService) -> None:
    """End a reply and keep what is written. A reply that is over stays as it is."""
    await service.stop(reply.key)


@router.get("", operation_id="listChats")
async def list_chats(owner: Owner, engine: Database, response: Response) -> PastChats:
    response.headers.update(NO_STORE)
    async with engine.connect() as db:
        return PastChats(
            chats=[
                PastChat(
                    id=chat.id,
                    title=chat.title,
                    last_message_at=chat.last_message_at.astimezone(UTC),
                )
                for chat in await chats_of(db, owner)
            ]
        )


@router.delete(
    "/{chat_id}", operation_id="deleteChat", status_code=204, responses=NOT_FOUND
)
async def delete_chat(
    chat_id: UUID, owner: Owner, engine: Database, service: ReplyService
) -> None:
    """Delete a chat with everything in it. A reply that is being written ends."""
    async with engine.begin() as db:
        gone = await delete_chats(db, owner, chat_id)
    if gone is None:
        raise not_found()
    service.drop(gone)


@router.get("/{chat_id}", operation_id="getChat", responses=NOT_FOUND)
async def get_chat(
    chat_id: UUID, owner: Owner, engine: Database, response: Response
) -> Chat:
    response.headers.update(NO_STORE)
    async with engine.connect() as db:
        last = (
            await db.execute(
                select(replies)
                .join(chats)
                .where(chats.c.owner_id == owner, chats.c.id == chat_id)
                .order_by(replies.c.key.desc())
                .limit(1)
            )
        ).one_or_none()
        if last is None:
            raise not_found()
        stored = await stored_messages(db, last.chat_key)
    return Chat(
        id=chat_id,
        messages=shown_messages(stored),
        last_reply=LastReply(id=last.id, status=last.status),
    )
