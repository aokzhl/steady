"""`search_notes`, the one function the service carries out itself (ADR-0016): the notes by their meaning and words.

Whose notes it looks through follows from the token of the request for the reply, never from what the model says.
"""

import logging
import re
from collections.abc import Collection, Sequence
from dataclasses import dataclass, field
from datetime import timedelta
from inspect import getdoc
from typing import Any
from uuid import UUID

from pydantic_ai import RunContext, Tool
from pydantic_ai.toolsets import FunctionToolset
from sqlalchemy import Row
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.llm.embedder import EmbeddingFailed
from assistant.note_search import repository
from assistant.note_search.text_index import folded
from assistant.note_search.vectors import Vectors
from assistant.spending.service import LimitReached
from assistant.tools import notes
from assistant.tools.notes import FoundNote, NotesFound, SearchNotes

log = logging.getLogger(__name__)

MOST_NOTES = 10
LOOKED_AT = 40
"""The nearest parts out of which the notes come: a long note may have many of them."""
NEAR_ENOUGH = 0.5
"""Of the likeness of the nearest one. The needed note was never below it, and most of the others were."""
MOST_WORDS = 12
FILLING = timedelta(minutes=1)
"""How long the texts may be on their way into a new index."""


class NoteSearch:
    def __init__(self, engine: AsyncEngine, vectors: Vectors):
        self._engine = engine
        self._vectors = vectors

    async def find(self, owner: UUID, question: str) -> NotesFound:
        try:
            [asked] = await self._vectors.of(owner, [question], "question")
        except (EmbeddingFailed, LimitReached) as error:
            # The words are looked for all the same.
            log.warning("Searching without meaning: %s", type(error).__name__)
            asked = None
        async with self._engine.connect() as db:
            near = await self._by_meaning(db, owner, asked) if asked else []
            named = await _by_words(db, owner, question)
            best = _merged(near, named)
            found = await _texts(db, owner, best)
            complete = asked is not None and await repository.is_filled(
                db, owner, self._vectors.model, FILLING
            )
        return NotesFound(notes=found, complete=complete)

    async def _by_meaning(
        self, db: AsyncConnection, owner: UUID, asked: list[float]
    ) -> Sequence[Row]:
        nearest = await repository.nearest_parts(
            db, owner, asked, self._vectors.model, LOOKED_AT
        )
        return [
            part
            for part in nearest
            if part.likeness > 0 and part.likeness >= nearest[0].likeness * NEAR_ENOUGH
        ]


async def _by_words(db: AsyncConnection, owner: UUID, question: str) -> Sequence[Row]:
    words = list(dict.fromkeys(re.findall(r"\w+", folded(question))))[:MOST_WORDS]
    if not words:
        return []
    return await repository.parts_with_words(db, owner, words, LOOKED_AT)


def _merged(*lists: Sequence[Row]) -> list[int]:
    """The best part of each task by its places in the lists, the tasks that are high in both first."""
    points: dict[int, float] = {}
    task_of: dict[int, UUID] = {}
    for parts in lists:
        for place, part in enumerate(parts):
            points[part.key] = points.get(part.key, 0) + 1 / (60 + place)
            task_of[part.key] = part.task_id
    best: dict[UUID, int] = {}
    for key in sorted(points, key=lambda key: -points[key]):
        best.setdefault(task_of[key], key)
    return list(best.values())[:MOST_NOTES]


async def _texts(db: AsyncConnection, owner: UUID, keys: list[int]) -> list[FoundNote]:
    found = await repository.titled_parts(db, owner, keys) if keys else []
    return [
        FoundNote(id=str(part.task_id), title=part.title, text=part.text or None)
        for part in found
    ]


@dataclass
class Answering:
    """The reply that calls the function."""

    owner: UUID
    search: NoteSearch
    refused: Collection[str] = field(default_factory=set)
    """The calls over the limit of the message."""


async def search_notes(
    context: RunContext[Answering], arguments: SearchNotes
) -> dict[str, Any]:
    if context.tool_call_id in context.deps.refused:
        return {"error": "Вызовы функций для этого сообщения закончились."}
    found = await context.deps.search.find(context.deps.owner, arguments.question)
    return found.model_dump(mode="json")


def note_functions() -> FunctionToolset[Answering]:
    described = getdoc(notes.search_notes)
    return FunctionToolset([Tool(search_notes, description=described)])
