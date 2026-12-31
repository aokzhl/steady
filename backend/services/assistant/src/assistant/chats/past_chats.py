"""The chats of an account as a list, and their deletion."""

from uuid import UUID

from sqlalchemy import Row, delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.chats.tables import chats, replies

LONGEST_TITLE = 200


def title_of(message: str) -> str:
    """The beginning of the first message, in one line."""
    return " ".join(message.split())[:LONGEST_TITLE].rstrip()


async def chats_of(db: AsyncConnection, owner: UUID) -> list[Row]:
    """The chats of the account, the last used first."""
    return list(
        await db.execute(
            select(chats.c.id, chats.c.title, chats.c.last_message_at)
            .where(chats.c.owner_id == owner, chats.c.deleted_at.is_(None))
            .order_by(chats.c.last_message_at.desc(), chats.c.key.desc())
        )
    )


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
