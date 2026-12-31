"""The chats of an account as a list, one of them, and their deletion."""

from collections.abc import Sequence
from uuid import UUID

from pydantic_ai import ModelMessage
from sqlalchemy import Row, delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.chats.messages import stored_messages
from assistant.chats.tables import chats, replies

LONGEST_TITLE = 200


def title_of(message: str) -> str:
    """The beginning of the first message, in one line."""
    return " ".join(message.split())[:LONGEST_TITLE].rstrip()


async def chats_of(engine: AsyncEngine, owner: UUID) -> Sequence[Row]:
    """The chats of the account, the last used first."""
    async with engine.connect() as db:
        return (
            await db.execute(
                select(chats.c.id, chats.c.title, chats.c.last_message_at)
                .where(chats.c.owner_id == owner, chats.c.deleted_at.is_(None))
                .order_by(chats.c.last_message_at.desc(), chats.c.key.desc())
            )
        ).all()


async def chat_of(
    engine: AsyncEngine, owner: UUID, chat_id: UUID
) -> tuple[Row, list[tuple[Row, list[ModelMessage]]]] | None:
    """The last reply of the chat and its messages; None if the account has no such chat."""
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
            return None
        return last, await stored_messages(db, last.chat_key)


async def reply_of(
    engine: AsyncEngine, owner: UUID, chat_id: UUID, reply_id: UUID
) -> Row | None:
    async with engine.connect() as db:
        return (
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


async def delete_chat(
    engine: AsyncEngine, owner: UUID, chat_id: UUID
) -> list[int] | None:
    async with engine.begin() as db:
        return await delete_chats(db, owner, chat_id)


async def delete_chats(
    db: AsyncConnection, owner: UUID, chat_id: UUID | None = None
) -> list[int] | None:
    """Delete one chat of the account, or all: the messages, the replies and their events.

    Returns the replies that were in them, for whoever writes one now; None if there was no such chat. Only the
    number of a chat stays, so that a late message from a device that still shows it cannot bring it back.
    """
    chosen = [chats.c.owner_id == owner, chats.c.deleted_at.is_(None)]
    if chat_id is not None:
        chosen.append(chats.c.id == chat_id)
    keys = (
        await db.scalars(
            update(chats)
            .where(*chosen)
            .values(deleted_at=func.now(), title="")
            .returning(chats.c.key)
        )
    ).all()
    if not keys:
        return None
    gone = await db.scalars(
        delete(replies).where(replies.c.chat_key.in_(keys)).returning(replies.c.key)
    )
    return list(gone)
