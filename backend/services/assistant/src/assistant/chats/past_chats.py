"""The chats of an account as a list, one of them, and their deletion."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.chats import repository
from assistant.chats.messages import StoredMessages, stored_messages

LONGEST_TITLE = 200


def title_of(message: str) -> str:
    """The beginning of the first message, in one line."""
    return " ".join(message.split())[:LONGEST_TITLE].rstrip()


async def chats_of(engine: AsyncEngine, owner: UUID) -> Sequence[Row]:
    """The chats of the account, the last used first."""
    async with engine.connect() as db:
        return await repository.chats_of(db, owner)


async def chat_of(
    engine: AsyncEngine, owner: UUID, chat_id: UUID
) -> tuple[Row, StoredMessages] | None:
    """The last reply of the chat and its messages; None if the account has no such chat."""
    async with engine.connect() as db:
        last = await repository.last_reply_of(db, owner, chat_id)
        if last is None:
            return None
        return last, await stored_messages(db, last.chat_key)


async def delete_chat(
    engine: AsyncEngine, owner: UUID, chat_id: UUID
) -> list[int] | None:
    """`delete_chats` for one chat, in a transaction of its own."""
    async with engine.begin() as db:
        return await delete_chats(db, owner, chat_id)


async def delete_chats(
    db: AsyncConnection, owner: UUID, chat_id: UUID | None = None
) -> list[int] | None:
    """Delete one chat of the account, or all: the messages, the replies and their events.

    Returns the replies that were in them, for whoever writes one now; None if there was no such chat. Only the
    number of a chat stays, so that a late message from a device that still shows it cannot bring it back.
    """
    keys = await repository.empty_chats(db, owner, chat_id)
    if not keys:
        return None
    return list(await repository.delete_replies(db, keys))
