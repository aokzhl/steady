"""Keeps the texts of the tasks for the search, only of accounts that may use the Assistant and have consented.

Focus sends them (`internal_api.py`) and `vectors.py` makes them comparable by meaning.
"""

import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import Row, delete, func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as insert_new
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.consent.service import ConsentText, allowed_owners, held_owners
from assistant.note_search.tables import indexed_texts, text_indexes, text_parts

PART = 1000
"""Characters of a note in one part: about a thought or two, which is what a question is about."""


@dataclass(frozen=True)
class TaskText:
    task_id: UUID
    change: int
    title: str | None
    """None for a task that is deleted."""
    note: str | None


class NotIndexed(Exception):
    """There is no such index: the account has taken its consent back, or has another index by now."""


async def refresh_indexes(engine: AsyncEngine, text: ConsentText) -> Sequence[Row]:
    """The indexes of now: one for each account that may use the Assistant and has consented to `text`.

    An index without that is deleted here. A withdrawal deletes its own at once (`forget_texts`).
    """
    has_index = select(text_indexes.c.owner_id)
    async with engine.begin() as db:
        await db.execute(
            delete(text_indexes).where(
                text_indexes.c.owner_id.not_in(allowed_owners(text))
            )
        )
        await db.execute(
            insert_new(text_indexes)
            .from_select(["owner_id"], held_owners(text, besides=has_index))
            .on_conflict_do_nothing()
        )
        return (
            await db.execute(select(text_indexes).order_by(text_indexes.c.id))
        ).all()


async def forget_texts(db: AsyncConnection, owner: UUID) -> None:
    """Delete the index of the account with all it holds."""
    await db.execute(delete(text_indexes).where(text_indexes.c.owner_id == owner))


async def store_texts(
    engine: AsyncEngine, index: int, texts: Sequence[TaskText]
) -> None:
    """Put the texts into the index, each unless a later one of its task has come before."""
    async with engine.begin() as db:
        held = await db.scalar(
            select(text_indexes.c.id)
            .where(text_indexes.c.id == index)
            .with_for_update(read=True)
        )
        if held is None:
            raise NotIndexed
        # Two requests at the same time take the tasks in one order.
        for text in sorted(texts, key=lambda text: (text.task_id, text.change)):
            await _store_text(db, index, text)


async def _store_text(db: AsyncConnection, index: int, text: TaskText) -> None:
    row = {"index_id": index, "task_id": text.task_id}
    await db.execute(
        insert_new(indexed_texts).values(**row, change=0).on_conflict_do_nothing()
    )
    of_task = (indexed_texts.c.index_id == index) & (
        indexed_texts.c.task_id == text.task_id
    )
    kept = (
        await db.execute(select(indexed_texts).where(of_task).with_for_update())
    ).one()
    if text.change <= kept.change:
        return
    await db.execute(
        update(indexed_texts)
        .where(of_task)
        .values(change=text.change, title=text.title)
    )
    parts = [] if text.title is None else [*dict.fromkeys(parts_of(text.note or ""))]
    of_parts = (text_parts.c.index_id == index) & (text_parts.c.task_id == text.task_id)
    if text.title == kept.title:
        # The parts that have not changed keep their vectors.
        same = set(
            await db.scalars(
                select(text_parts.c.text).where(of_parts, text_parts.c.text.in_(parts))
            )
        )
    else:
        same = set()
    await db.execute(delete(text_parts).where(of_parts, text_parts.c.text.not_in(same)))
    added = [
        {
            **row,
            "text": part,
            "words": func.to_tsvector("russian", folded(f"{text.title} {part}")),
        }
        for part in parts
        if part not in same
    ]
    if added:
        await db.execute(insert(text_parts).values(added))


def folded(text: str) -> str:
    """Spelled as the search compares it."""
    return text.lower().replace("ё", "е")


def parts_of(note: str) -> list[str]:
    """The note in parts, broken at the ends of lines, else of sentences, else of words. One part at least."""
    parts: list[str] = []
    for piece in _pieces(note.strip()):
        if parts and len(parts[-1]) + len(piece) <= PART:
            parts[-1] += piece
        else:
            parts.append(piece)
    return [part.strip() for part in parts if part.strip()] or [""]


def _pieces(text: str) -> Iterator[str]:
    """The lines of the text, the long ones in sentences, words or, at worst, in stretches."""
    for line in text.splitlines(keepends=True):
        if len(line) <= PART:
            yield line
            continue
        for sentence in re.split(r"(?<=[.!?…;]) ", line):
            if len(sentence) < PART:
                yield sentence + " "
                continue
            for word in sentence.split(" "):
                for start in range(0, max(len(word), 1), PART - 1):
                    yield word[start : start + PART - 1] + (
                        " " if start + PART - 1 >= len(word) else ""
                    )
