"""The chats of an account: a message or the results of functions come in, a numbered stream goes out."""

from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import BaseModel, Field, JsonValue
from sqlalchemy import Row, select
from sqlalchemy.ext.asyncio import AsyncEngine

from assistant.auth import ErrorDetail, Owner, verified_owner
from assistant.consent import AccessDenied, ConsentText, Denial, require_access
from assistant.history import shown_messages, stored_messages
from assistant.past_chats import chats_of, delete_chats
from assistant.replies import Replies, Status, Turn
from assistant.spending import Limit, LimitReached, Spending
from assistant.tables import chats, replies
from assistant.turns import Conflict, DoesNotFit, ReplyRequest, accept

Responses = dict[int | str, dict[str, Any]]


def refusal(status: int, model: type[BaseModel], description: str) -> Responses:
    """Spelled out, because `model` would describe the refusals of a stream as events, and they are JSON."""
    schema = model.model_json_schema()
    return {
        status: {
            "description": description,
            "content": {"application/json": {"schema": schema}},
        }
    }


UNAUTHORIZED = {
    **refusal(401, ErrorDetail, "Missing or invalid access token"),
    **refusal(503, ErrorDetail, "Identity provider unavailable"),
}

router = APIRouter(
    prefix="/chats",
    dependencies=[Depends(verified_owner)],
    responses=UNAUTHORIZED,
)

NO_STORE = {"Cache-Control": "no-store"}


class ConflictDetail(BaseModel):
    detail: Conflict


class DenialDetail(BaseModel):
    detail: Denial


class LimitDetail(BaseModel):
    detail: Limit
    answers_again_at: Annotated[
        datetime, Field(description="When a message will be answered again")
    ]


async def refuse_over_limit(_: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, LimitReached)
    detail = LimitDetail(
        detail=error.limit, answers_again_at=error.answers_again_at.astimezone(UTC)
    )
    return JSONResponse(detail.model_dump(mode="json"), 429, headers=NO_STORE)


class LastReply(BaseModel):
    id: UUID
    status: Status


class Chat(BaseModel):
    id: UUID
    messages: Annotated[
        list[dict[str, JsonValue]],
        Field(
            description="UIMessage[] of the AI SDK 7. A call that waits for its result is `input-available`."
        ),
    ]
    last_reply: Annotated[
        LastReply,
        Field(description="The text of a running reply comes only with its events"),
    ]


class PastChat(BaseModel):
    id: UUID
    title: Annotated[str, Field(description="The beginning of its first message")]
    last_message_at: Annotated[
        datetime, Field(description="When the person last wrote in it")
    ]


class PastChats(BaseModel):
    chats: Annotated[list[PastChat], Field(description="The last used first")]


def not_found() -> HTTPException:
    """The same for a number nobody has used and for one of another account."""
    return HTTPException(404, "Not found", headers=NO_STORE)


def events_deleted() -> HTTPException:
    return HTTPException(410, "Events deleted", headers=NO_STORE)


NOT_FOUND = refusal(404, ErrorDetail, "The account has none")
GONE = refusal(
    410,
    ErrorDetail,
    "The events are deleted a day after the reply; the messages of the chat stay",
)


def database(request: Request) -> AsyncEngine:
    return request.app.state.database


def reply_service(request: Request) -> Replies:
    return request.app.state.replies


def spending_service(request: Request) -> Spending:
    return request.app.state.spending


def shown_text(request: Request) -> ConsentText:
    return request.app.state.consent


Database = Annotated[AsyncEngine, Depends(database)]
ReplyService = Annotated[Replies, Depends(reply_service)]
SpendingService = Annotated[Spending, Depends(spending_service)]
ShownText = Annotated[ConsentText, Depends(shown_text)]


async def requested_reply(
    chat_id: UUID, reply_id: UUID, owner: Owner, engine: Database
) -> Row:
    async with engine.connect() as db:
        reply = (
            await db.execute(
                select(replies)
                .join(chats)
                .where(
                    chats.c.owner_id == owner,
                    chats.c.id == chat_id,
                    replies.c.id == reply_id,
                )
            )
        ).one_or_none()
    if reply is None:
        raise not_found()
    return reply


RequestedReply = Annotated[Row, Depends(requested_reply)]


# The refusals below are dependencies: once an endpoint streams, its status is already sent.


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
        async with engine.begin() as db:
            await require_access(db, owner, text)
            accepted = await accept(db, spending, owner, chat_id, asked)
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
