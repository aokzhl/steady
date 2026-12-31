"""Queries to the tables of the feature. The caller opens the transaction and ends it."""

from collections.abc import Collection, Sequence
from datetime import timedelta
from uuid import UUID

from sqlalchemy import Row, delete, exists, func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as insert_new
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.chats.tables import chats, messages, replies, reply_events

# The chats.


async def begin_chat(
    db: AsyncConnection, owner: UUID, chat_id: UUID, title: str
) -> None:
    """Nothing changes when the account has used the number before."""
    await db.execute(
        insert_new(chats)
        .values(owner_id=owner, id=chat_id, title=title)
        .on_conflict_do_nothing()
    )


async def lock_chat(db: AsyncConnection, owner: UUID, chat_id: UUID) -> Row:
    return (
        await db.execute(
            select(chats.c.key, chats.c.deleted_at)
            .where(chats.c.owner_id == owner, chats.c.id == chat_id)
            .with_for_update()
        )
    ).one()


async def move_chat_up(db: AsyncConnection, chat_key: int) -> None:
    """The person has just written in it."""
    await db.execute(
        update(chats).where(chats.c.key == chat_key).values(last_message_at=func.now())
    )


async def chats_of(db: AsyncConnection, owner: UUID) -> Sequence[Row]:
    """The last used first."""
    return (
        await db.execute(
            select(chats.c.id, chats.c.title, chats.c.last_message_at)
            .where(chats.c.owner_id == owner, chats.c.deleted_at.is_(None))
            .order_by(chats.c.last_message_at.desc(), chats.c.key.desc())
        )
    ).all()


async def clear_chats(
    db: AsyncConnection, owner: UUID, chat_id: UUID | None
) -> Sequence[int]:
    """Delete one chat of the account, or all, but for their numbers; the keys of those that were not deleted yet."""
    chosen = [chats.c.owner_id == owner, chats.c.deleted_at.is_(None)]
    if chat_id is not None:
        chosen.append(chats.c.id == chat_id)
    return (
        await db.scalars(
            update(chats)
            .where(*chosen)
            .values(deleted_at=func.now(), title="")
            .returning(chats.c.key)
        )
    ).all()


# The replies.


async def add_reply(
    db: AsyncConnection,
    chat_key: int,
    reply_id: UUID,
    *,
    request_digest: str,
    message_id: str | None,
    answer_id: UUID,
    lease: timedelta,
    silent_model: str | None,
) -> int:
    return (
        await db.execute(
            insert(replies)
            .values(
                chat_key=chat_key,
                id=reply_id,
                request_digest=request_digest,
                message_id=message_id,
                answer_id=answer_id,
                alive_until=func.now() + lease,
                silent_model=silent_model,
            )
            .returning(replies.c.key)
        )
    ).scalar_one()


async def reply_in_chat(
    db: AsyncConnection, chat_key: int, reply_id: UUID
) -> Row | None:
    return (
        await db.execute(
            select(replies)
            .where(replies.c.chat_key == chat_key)
            .where(replies.c.id == reply_id)
        )
    ).one_or_none()


async def last_reply(db: AsyncConnection, chat_key: int) -> Row | None:
    return (
        await db.execute(
            select(replies)
            .where(replies.c.chat_key == chat_key)
            .order_by(replies.c.key.desc())
            .limit(1)
        )
    ).one_or_none()


async def has_message(db: AsyncConnection, chat_key: int, message_id: str) -> bool:
    """Whether a reply of the chat answers the message."""
    return bool(
        await db.scalar(
            select(
                exists().where(
                    replies.c.chat_key == chat_key, replies.c.message_id == message_id
                )
            )
        )
    )


async def reply_of(
    db: AsyncConnection, owner: UUID, chat_id: UUID, reply_id: UUID
) -> Row | None:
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


async def last_reply_of(db: AsyncConnection, owner: UUID, chat_id: UUID) -> Row | None:
    return (
        await db.execute(
            select(replies)
            .join(chats)
            .where(chats.c.owner_id == owner, chats.c.id == chat_id)
            .order_by(replies.c.key.desc())
            .limit(1)
        )
    ).one_or_none()


async def running_replies_of(db: AsyncConnection, owner: UUID) -> Sequence[int]:
    return (
        await db.scalars(
            select(replies.c.key)
            .join(chats)
            .where(chats.c.owner_id == owner, replies.c.status == "running")
        )
    ).all()


async def status_of(db: AsyncConnection, reply_key: int) -> str | None:
    return (
        await db.execute(select(replies.c.status).where(replies.c.key == reply_key))
    ).scalar_one_or_none()


async def chat_key_of(db: AsyncConnection, reply_key: int) -> int:
    return (
        await db.execute(select(replies.c.chat_key).where(replies.c.key == reply_key))
    ).scalar_one()


async def close_reply(
    db: AsyncConnection,
    reply_key: int,
    status: str,
    last_events: int,
    silent_model: str | None,
) -> Row | None:
    """End a running reply and leave room for so many last events. Its `chat_key` and `last_event`; None if it is
    not running any more."""
    return (
        await db.execute(
            update(replies)
            .where(replies.c.key == reply_key, replies.c.status == "running")
            .values(
                status=status,
                finished_at=func.now(),
                last_event=replies.c.last_event + last_events,
                silent_model=func.coalesce(silent_model, replies.c.silent_model),
            )
            .returning(replies.c.chat_key, replies.c.last_event)
        )
    ).one_or_none()


async def renew_leases(
    db: AsyncConnection, reply_keys: Collection[int], lease: timedelta
) -> set[int]:
    """The replies out of these that are still running."""
    return set(
        await db.scalars(
            update(replies)
            .where(replies.c.key.in_(reply_keys), replies.c.status == "running")
            .values(alive_until=func.now() + lease)
            .returning(replies.c.key)
        )
    )


async def abandoned_replies(db: AsyncConnection) -> Sequence[int]:
    """The running ones that no process has renewed the lease of in time."""
    return (
        await db.scalars(
            select(replies.c.key).where(
                replies.c.status == "running",
                replies.c.alive_until < func.now(),
            )
        )
    ).all()


async def delete_replies(
    db: AsyncConnection, chat_keys: Collection[int]
) -> Sequence[int]:
    """With their events and messages; the keys of the replies."""
    return (
        await db.scalars(
            delete(replies)
            .where(replies.c.chat_key.in_(chat_keys))
            .returning(replies.c.key)
        )
    ).all()


# The events of the replies.


async def next_event(db: AsyncConnection, reply_key: int) -> int | None:
    """The number for one more event; None if the reply is not running any more."""
    return await db.scalar(
        update(replies)
        .where(replies.c.key == reply_key, replies.c.status == "running")
        .values(last_event=replies.c.last_event + 1)
        .returning(replies.c.last_event)
    )


async def add_events(
    db: AsyncConnection, reply_key: int, first: int, events: Sequence[str]
) -> None:
    await db.execute(
        insert(reply_events),
        [
            {"reply_key": reply_key, "number": number, "data": data}
            for number, data in enumerate(events, first)
        ],
    )


async def events_after(
    db: AsyncConnection, reply_key: int, after: int
) -> Sequence[Row]:
    return (
        await db.execute(
            select(reply_events.c.number, reply_events.c.data)
            .where(
                reply_events.c.reply_key == reply_key,
                reply_events.c.number > after,
            )
            .order_by(reply_events.c.number)
        )
    ).all()


async def events_besides(
    db: AsyncConnection, reply_key: int, besides: str
) -> Sequence[str]:
    """What the events hold, in their order, without the ones that hold `besides`."""
    return (
        await db.scalars(
            select(reply_events.c.data)
            .where(
                reply_events.c.reply_key == reply_key,
                reply_events.c.data != besides,
            )
            .order_by(reply_events.c.number)
        )
    ).all()


async def mark_events_deleted(
    db: AsyncConnection, lifetime: timedelta
) -> Sequence[int]:
    """Mark some replies that ended longer ago than `lifetime`; their events are for `delete_events`."""
    old = (
        select(replies.c.key)
        .where(~replies.c.events_deleted, replies.c.finished_at < func.now() - lifetime)
        .limit(100)
    )
    return (
        await db.scalars(
            update(replies)
            .where(replies.c.key.in_(old))
            .values(events_deleted=True)
            .returning(replies.c.key)
        )
    ).all()


async def delete_events(db: AsyncConnection, reply_keys: Collection[int]) -> None:
    await db.execute(
        delete(reply_events).where(reply_events.c.reply_key.in_(reply_keys))
    )


# The messages, in groups: each is what one reply has added.


async def add_messages(
    db: AsyncConnection, chat_key: int, reply_key: int, payload: str
) -> None:
    await db.execute(
        insert(messages).values(chat_key=chat_key, reply_key=reply_key, payload=payload)
    )


async def messages_of_chat(db: AsyncConnection, chat_key: int) -> Sequence[Row]:
    """The groups in their order, each a reply with its `group_key` and `payload`."""
    return (
        await db.execute(
            select(replies, messages.c.key.label("group_key"), messages.c.payload)
            .join(messages, messages.c.reply_key == replies.c.key)
            .where(messages.c.chat_key == chat_key)
            .order_by(messages.c.key)
        )
    ).all()


async def change_messages(db: AsyncConnection, group_key: int, payload: str) -> None:
    await db.execute(
        update(messages).where(messages.c.key == group_key).values(payload=payload)
    )


async def delete_messages_of_reply(db: AsyncConnection, reply_key: int) -> None:
    await db.execute(delete(messages).where(messages.c.reply_key == reply_key))
