"""Keeps the texts of the tasks for the search, only of accounts that may use the Assistant and have consented.

Focus sends them (`internal_api.py`) and `vectors.py` makes them comparable by meaning.
"""

import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.consent.service import ConsentText, allowed_owners, held_owners
from assistant.note_search import repository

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
    async with engine.begin() as db:
        await repository.keep_indexes_of(db, allowed_owners(text))
        await repository.add_indexes(
            db, held_owners(text, besides=repository.indexed_owners())
        )
        return await repository.all_indexes(db)


async def forget_texts(db: AsyncConnection, owner: UUID) -> None:
    """Delete the index of the account with all it holds."""
    await repository.delete_index_of(db, owner)


async def store_texts(
    engine: AsyncEngine, index: int, texts: Sequence[TaskText]
) -> None:
    """Put the texts into the index, each unless a later one of its task has come before."""
    async with engine.begin() as db:
        if not await repository.hold_index(db, index):
            raise NotIndexed
        # Two requests at the same time take the tasks in one order.
        for text in sorted(texts, key=lambda text: (text.task_id, text.change)):
            await _store_text(db, index, text)


async def _store_text(db: AsyncConnection, index: int, text: TaskText) -> None:
    kept = await repository.lock_text(db, index, text.task_id)
    if text.change <= kept.change:
        return
    await repository.change_text(db, index, text.task_id, text.change, text.title)
    parts = [] if text.title is None else [*dict.fromkeys(parts_of(text.note or ""))]
    if text.title == kept.title:
        # The parts that have not changed keep their vectors.
        same = await repository.parts_among(db, index, text.task_id, parts)
    else:
        same = set()
    await repository.delete_parts_besides(db, index, text.task_id, same)
    added = {part: folded(f"{text.title} {part}") for part in parts if part not in same}
    if added:
        await repository.add_parts(db, index, text.task_id, added)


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
