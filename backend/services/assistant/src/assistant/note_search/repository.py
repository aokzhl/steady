"""Queries to the tables of the feature. The caller opens the transaction and ends it."""

from collections.abc import Collection, Mapping, Sequence
from datetime import timedelta
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    Float,
    Integer,
    Row,
    Select,
    case,
    cast,
    delete,
    exists,
    func,
    insert,
    or_,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import insert as insert_new
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.note_search.tables import Vector, indexed_texts, text_indexes, text_parts

# The indexes and the texts in them.


def indexed_owners() -> Select[tuple[UUID]]:
    """A subquery: the accounts that have an index."""
    return select(text_indexes.c.owner_id)


async def keep_indexes_of(db: AsyncConnection, owners: Select[tuple[UUID]]) -> None:
    """Delete the indexes of all the others."""
    await db.execute(delete(text_indexes).where(text_indexes.c.owner_id.not_in(owners)))


async def add_indexes(db: AsyncConnection, owners: Select[tuple[UUID]]) -> None:
    await db.execute(
        insert_new(text_indexes)
        .from_select(["owner_id"], owners)
        .on_conflict_do_nothing()
    )


async def all_indexes(db: AsyncConnection) -> Sequence[Row]:
    return (await db.execute(select(text_indexes).order_by(text_indexes.c.id))).all()


async def delete_index_of(db: AsyncConnection, owner: UUID) -> None:
    await db.execute(delete(text_indexes).where(text_indexes.c.owner_id == owner))


async def hold_index(db: AsyncConnection, index: int) -> bool:
    """Whether there is such an index. Nobody can delete it until the end of the transaction."""
    held = await db.scalar(
        select(text_indexes.c.id)
        .where(text_indexes.c.id == index)
        .with_for_update(read=True)
    )
    return held is not None


async def lock_text(db: AsyncConnection, index: int, task_id: UUID) -> Row:
    """The text of the task as it is kept. One that is new gets its row here, with `change` 0."""
    await db.execute(
        insert_new(indexed_texts)
        .values(index_id=index, task_id=task_id, change=0)
        .on_conflict_do_nothing()
    )
    return (
        await db.execute(
            select(indexed_texts).where(_of_task(index, task_id)).with_for_update()
        )
    ).one()


async def change_text(
    db: AsyncConnection, index: int, task_id: UUID, change: int, title: str | None
) -> None:
    await db.execute(
        update(indexed_texts)
        .where(_of_task(index, task_id))
        .values(change=change, title=title)
    )


def _of_task(index: int, task_id: UUID) -> ColumnElement[bool]:
    return (indexed_texts.c.index_id == index) & (indexed_texts.c.task_id == task_id)


# The parts of the texts.


async def parts_among(
    db: AsyncConnection, index: int, task_id: UUID, texts: Collection[str]
) -> set[str]:
    """Which of the texts are parts of the task already."""
    return set(
        await db.scalars(
            select(text_parts.c.text).where(
                _parts_of_task(index, task_id), text_parts.c.text.in_(texts)
            )
        )
    )


async def delete_parts_besides(
    db: AsyncConnection, index: int, task_id: UUID, kept: Collection[str]
) -> None:
    await db.execute(
        delete(text_parts).where(
            _parts_of_task(index, task_id), text_parts.c.text.not_in(kept)
        )
    )


async def add_parts(
    db: AsyncConnection, index: int, task_id: UUID, parts: Mapping[str, str]
) -> None:
    """Each part with the words it is found by."""
    await db.execute(
        insert(text_parts).values(
            [
                {
                    "index_id": index,
                    "task_id": task_id,
                    "text": part,
                    "words": func.to_tsvector("russian", words),
                }
                for part, words in parts.items()
            ]
        )
    )


def _parts_of_task(index: int, task_id: UUID) -> ColumnElement[bool]:
    return (text_parts.c.index_id == index) & (text_parts.c.task_id == task_id)


# The search.


async def nearest_parts(
    db: AsyncConnection, owner: UUID, asked: list[float], model: str, limit: int
) -> Sequence[Row]:
    """The parts with a vector of the model and their `likeness`, the likest first."""
    distance = text_parts.c.vector.op("<=>", return_type=Float())(cast(asked, Vector))
    likeness = (1 - distance).label("likeness")
    return (
        await db.execute(
            select(text_parts.c.key, text_parts.c.task_id, likeness)
            .join(text_indexes, text_indexes.c.id == text_parts.c.index_id)
            .where(
                text_indexes.c.owner_id == owner,
                text_parts.c.vector_model == model,
            )
            .order_by(likeness.desc(), text_parts.c.key)
            .limit(limit)
        )
    ).all()


async def parts_with_words(
    db: AsyncConnection, owner: UUID, words: Sequence[str], limit: int
) -> Sequence[Row]:
    """The parts with the words in any form, or with a piece of a name or a number, the most words first."""
    written = func.lower(indexed_texts.c.title + " " + text_parts.c.text)
    written = func.replace(written, "ё", "е")
    matches = []
    for word in words:
        asked = func.plainto_tsquery("russian", word)
        match = text_parts.c.words.op("@@")(asked)
        if len(word) >= 4 or any(letter.isdigit() for letter in word):
            # Not of a word like «который», which the dictionary leaves out.
            is_told = func.numnode(asked) > 0
            match = or_(match, is_told & (func.strpos(written, word) > 0))
        matches.append(match)
    count = sum(
        (cast(match, Integer) for match in matches[1:]), cast(matches[0], Integer)
    )
    return (
        await db.execute(
            select(text_parts.c.key, text_parts.c.task_id)
            .select_from(text_parts)
            .join(indexed_texts)
            .join(text_indexes, text_indexes.c.id == text_parts.c.index_id)
            .where(text_indexes.c.owner_id == owner, or_(*matches))
            .order_by(count.desc(), text_parts.c.key)
            .limit(limit)
        )
    ).all()


async def titled_parts(
    db: AsyncConnection, owner: UUID, keys: Sequence[int]
) -> Sequence[Row]:
    """The parts with the titles of their tasks, in the order of the keys."""
    order = case({key: place for place, key in enumerate(keys)}, value=text_parts.c.key)
    return (
        await db.execute(
            select(text_parts.c.task_id, text_parts.c.text, indexed_texts.c.title)
            .select_from(text_parts)
            .join(indexed_texts)
            .join(text_indexes, text_indexes.c.id == text_parts.c.index_id)
            .where(text_indexes.c.owner_id == owner, text_parts.c.key.in_(keys))
            .order_by(order)
        )
    ).all()


async def is_filled(
    db: AsyncConnection, owner: UUID, model: str, filling: timedelta
) -> bool:
    """Whether the account has an index older than `filling`, and all its parts have vectors of the model."""
    waits = exists().where(
        text_parts.c.index_id == text_indexes.c.id,
        text_parts.c.vector_model.is_distinct_from(model),
    )
    return bool(
        await db.scalar(
            select(~waits).where(
                text_indexes.c.owner_id == owner,
                text_indexes.c.created_at < func.now() - filling,
            )
        )
    )


# The queue of the parts that wait for a vector.


async def end_delays(db: AsyncConnection) -> None:
    await db.execute(
        update(text_parts)
        .where(
            text_parts.c.vector_model.is_(None),
            text_parts.c.retry_at > func.now(),
        )
        .values(retry_at=func.now())
    )


async def requeue_some_of_other_models(db: AsyncConnection, model: str) -> bool:
    """False when there is none."""
    others = (
        select(text_parts.c.key).where(text_parts.c.vector_model != model).limit(1000)
    )
    again = await db.execute(
        update(text_parts)
        .where(text_parts.c.key.in_(others))
        .values(vector=None, vector_model=None, retry_at=func.now())
    )
    return again.rowcount > 0


def _waiting() -> Select[tuple[int, str, str | None, UUID]]:
    """The newest first."""
    return (
        select(
            text_parts.c.key,
            text_parts.c.text,
            indexed_texts.c.title,
            text_indexes.c.owner_id,
        )
        .select_from(text_parts)
        .join(indexed_texts)
        .join(text_indexes, text_indexes.c.id == text_parts.c.index_id)
        .where(
            text_parts.c.vector_model.is_(None),
            text_parts.c.retry_at <= func.now(),
        )
        .order_by(text_parts.c.key.desc())
    )


async def newest_waiting(db: AsyncConnection) -> Row | None:
    return (await db.execute(_waiting().limit(1))).one_or_none()


async def waiting_of(db: AsyncConnection, owner: UUID, limit: int) -> Sequence[Row]:
    return (
        await db.execute(
            _waiting().where(text_indexes.c.owner_id == owner).limit(limit)
        )
    ).all()


async def is_there(db: AsyncConnection, key: int) -> bool:
    found = await db.scalar(select(text_parts.c.key).where(text_parts.c.key == key))
    return found is not None


async def put_off(db: AsyncConnection, key: int, delay: timedelta) -> None:
    await db.execute(
        update(text_parts)
        .where(text_parts.c.key == key)
        .values(retry_at=func.now() + delay)
    )


async def store_vector(
    db: AsyncConnection, key: int, vector: list[float], model: str
) -> None:
    """A part that has changed meanwhile is another one, or none."""
    await db.execute(
        update(text_parts)
        .where(text_parts.c.key == key)
        .values(vector=vector, vector_model=model)
    )
