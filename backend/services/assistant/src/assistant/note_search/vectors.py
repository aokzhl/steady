"""Makes the vectors of the search and pays for them."""

import asyncio
import logging
from collections.abc import Sequence
from datetime import timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.exc import TimeoutError as PoolTimeout
from sqlalchemy.ext.asyncio import AsyncEngine

from assistant.consent.service import ConsentText
from assistant.llm.embedder import Embedder, EmbeddingFailed, Kind
from assistant.note_search.tables import indexed_texts, text_indexes, text_parts
from assistant.note_search.text_index import refresh_indexes
from assistant.spending.service import LimitReached, Spending

log = logging.getLogger(__name__)

BATCH = 32
"""Parts in one request."""
LOOK_EVERY = 1.0
"""Seconds between looks for new parts when there were none."""
REFRESH_EVERY = 5.0
PAUSES = (5.0, 15.0, 60.0, 300.0)
"""Seconds without a request after the model has failed once, twice and so on."""
REFUSED_AGAIN_IN = timedelta(days=1)
"""When a text that the model refuses is tried again. Until then only its words find it."""


class Vectors:
    """The model of the vectors with every request paid for."""

    def __init__(self, embedder: Embedder, spending: Spending):
        self._embedder = embedder
        self._spending = spending
        self.model = embedder.name

    async def of(
        self, owner: UUID, texts: Sequence[str], kind: Kind
    ) -> list[list[float]]:
        """The vectors of the texts; fails with `EmbeddingFailed` or `LimitReached`."""
        most = self._embedder.most(sum(map(len, texts)))
        if most is None:
            return (await self._embedder.embed(texts, kind)).vectors
        request = await self._spending.reserve_embedding(owner, self.model, most)
        cost: Decimal | None = None
        generation = None
        try:
            embedded = await self._embedder.embed(texts, kind)
            cost, generation = embedded.cost, embedded.generation
            return embedded.vectors
        except EmbeddingFailed as error:
            cost = error.cost
            raise
        finally:
            await self._spending.settle(request, cost, generation)

    async def close(self) -> None:
        await self._embedder.close()


class Indexer:
    """Gives every part of the index the vector of the present model. The table of the parts is its queue."""

    def __init__(self, engine: AsyncEngine, vectors: Vectors, consent: ConsentText):
        self._engine = engine
        self._vectors = vectors
        self._consent = consent
        self._failures = 0

    async def tend(self) -> None:
        clock = asyncio.get_running_loop().time
        refreshed = float("-inf")
        is_new = True
        while True:
            pause = LOOK_EVERY
            try:
                if is_new:
                    # Another model, which comes only with a start, may take what the one before refused.
                    await self._try_refused_again()
                    is_new = False
                if clock() - refreshed > REFRESH_EVERY:
                    async with self._engine.begin() as db:
                        # Also of those who have left the beta or agreed to an earlier text.
                        await refresh_indexes(db, self._consent)
                    await self._forget_other_models()
                    refreshed = clock()
                if await self._fill_some():
                    pause = 0
                self._failures = 0
            except (DBAPIError, PoolTimeout, EmbeddingFailed, LimitReached) as error:
                # Of the database only the kind: its text may quote a note.
                reason = str(error) if isinstance(error, EmbeddingFailed) else ""
                log.warning(
                    "Could not index texts: %s %s", type(error).__name__, reason
                )
                pause = PAUSES[min(self._failures, len(PAUSES) - 1)]
                self._failures += 1
            await asyncio.sleep(pause)

    async def _try_refused_again(self) -> None:
        async with self._engine.begin() as db:
            await db.execute(
                update(text_parts)
                .where(
                    text_parts.c.vector_model.is_(None),
                    text_parts.c.retry_at > func.now(),
                )
                .values(retry_at=func.now())
            )

    async def _forget_other_models(self) -> None:
        """Put the parts whose vectors are of another model back into the queue: nothing compares them any more."""
        others = (
            select(text_parts.c.key)
            .where(text_parts.c.vector_model != self._vectors.model)
            .limit(1000)
        )
        while True:
            async with self._engine.begin() as db:
                again = await db.execute(
                    update(text_parts)
                    .where(text_parts.c.key.in_(others))
                    .values(vector=None, vector_model=None, retry_at=func.now())
                )
            if again.rowcount == 0:
                return

    async def _fill_some(self) -> bool:
        """Get the vectors of some parts of one account, the newest first; False when none waits."""
        waiting = (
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
        )
        async with self._engine.connect() as db:
            newest = (
                await db.execute(waiting.order_by(text_parts.c.key.desc()).limit(1))
            ).one_or_none()
            if newest is None:
                return False
            parts = (
                await db.execute(
                    waiting.where(text_indexes.c.owner_id == newest.owner_id)
                    .order_by(text_parts.c.key.desc())
                    .limit(BATCH)
                )
            ).all()
        texts = {part.key: f"{part.title}\n\n{part.text}".strip() for part in parts}
        try:
            await self._fill(newest.owner_id, texts)
        except EmbeddingFailed as error:
            if not error.is_of_text:
                raise
            for key, text in texts.items():
                await self._fill_or_put_off(newest.owner_id, key, text)
        return True

    async def _fill_or_put_off(self, owner: UUID, key: int, text: str) -> None:
        """One of the texts is what the model refuses: the others must not wait for it."""
        async with self._engine.connect() as db:
            is_there = await db.scalar(
                select(text_parts.c.key).where(text_parts.c.key == key)
            )
        if is_there is None:
            # The consent may have ended since the texts were read.
            return
        try:
            await self._fill(owner, {key: text})
        except EmbeddingFailed as error:
            if not error.is_of_text:
                raise
            log.warning("The model refuses a text: %s", error)
            async with self._engine.begin() as db:
                await db.execute(
                    update(text_parts)
                    .where(text_parts.c.key == key)
                    .values(retry_at=func.now() + REFUSED_AGAIN_IN)
                )

    async def _fill(self, owner: UUID, texts: dict[int, str]) -> None:
        vectors = await self._vectors.of(owner, list(texts.values()), "text")
        async with self._engine.begin() as db:
            for key, vector in zip(texts, vectors, strict=True):
                # A part that has changed meanwhile is another one, or none.
                await db.execute(
                    update(text_parts)
                    .where(text_parts.c.key == key)
                    .values(vector=vector, vector_model=self._vectors.model)
                )
