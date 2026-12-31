"""Counts the messages of people and the money of the service, and refuses what goes over the limits.

Both are taken before the model is asked, for the first request of a reply in the transaction that accepts it,
so requests at the same time cannot pass a limit together. The price of a request is known only after it: until
then the most it can cost is taken.
"""

import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic_ai import ModelMessage, RunContext
from pydantic_ai.models import (
    Model,
    ModelRequestParameters,
    StreamedResponse,
)
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.settings import ModelSettings
from sqlalchemy.exc import DBAPIError
from sqlalchemy.exc import TimeoutError as PoolTimeout
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.llm.chat_model import Billing, ChatModel
from assistant.llm.length import length_of
from assistant.spending import repository
from assistant.spending.limits import Limits

log = logging.getLogger(__name__)

LOOK_UP_EVERY = 10.0
RUNNING = timedelta(minutes=3)
"""After this long a request is over for sure, and its cost is known or lost."""
UNSEEN = 40_000
"""Characters that every request has beside the messages: the instructions and the functions."""

Limit = Literal["daily_messages", "monthly_budget"]


class LimitReached(Exception):
    def __init__(self, limit: Limit, answers_again_at: datetime):
        self.limit: Limit = limit
        self.answers_again_at = answers_again_at


class Spending:
    def __init__(self, engine: AsyncEngine, chat_model: ChatModel, limits: Limits):
        self._engine = engine
        self._chat_model = chat_model
        self._billing = chat_model.billing
        self._limits = limits
        self._settling: set[asyncio.Task[None]] = set()

    async def count_message(self, db: AsyncConnection, owner: UUID) -> None:
        if not await repository.count_message(
            db, owner, self._limits.time_zone, self._limits.daily_messages
        ):
            raise await self._reached(db, "daily_messages", "day")

    async def reserve(
        self,
        db: AsyncConnection,
        owner: UUID,
        reply_key: int,
        characters: int,
        silent: str | None = None,
    ) -> int | None:
        """Take the most that a request with so many characters of messages can cost; none for a free model.

        `silent` is the model that has just kept silent, as for `metered`.
        """
        if self._billing is None:
            return None
        most = self._billing.most(characters + UNSEEN)
        return await self._take(
            db, owner, reply_key, self._chat_model.after(silent).model_name, most
        )

    async def reserve_embedding(self, owner: UUID, model: str, most: Decimal) -> int:
        async with self._engine.begin() as db:
            return await self._take(db, owner, None, model, most)

    async def _take(
        self,
        db: AsyncConnection,
        owner: UUID,
        reply_key: int | None,
        model: str,
        most: Decimal,
    ) -> int:
        await repository.lock_budget(db)
        spent, running = await repository.dollars_of_month(
            db, self._limits.time_zone, RUNNING
        )
        if spent + most > self._limits.monthly_budget:
            if spent - running + most > self._limits.monthly_budget:
                raise await self._reached(db, "monthly_budget", "month")
            # Most of what is taken for the requests that run now will be free again.
            soon = await repository.moment_after(db, RUNNING)
            raise LimitReached("monthly_budget", soon)
        return await repository.add_request(db, owner, reply_key, model, most)

    async def _reached(
        self, db: AsyncConnection, limit: Limit, period: Literal["day", "month"]
    ) -> LimitReached:
        again = await repository.next_beginning(db, period, self._limits.time_zone)
        return LimitReached(limit, again)

    def metered(
        self, owner: UUID, reply_key: int, first: int | None, silent: str | None = None
    ) -> Model:
        """The model for one reply; `first` is what `reserve` gave for its first request, `silent` the model that
        has just kept silent."""
        model = self._chat_model.after(silent)
        if self._billing is None or first is None:
            return model
        return _MeteredModel(
            model, self, self._billing, owner, reply_key, first, silent
        )

    async def reserve_another(
        self, owner: UUID, reply_key: int, characters: int, silent: str | None
    ) -> int:
        async with self._engine.begin() as db:
            key = await self.reserve(db, owner, reply_key, characters, silent)
        assert key is not None
        return key

    async def settle(
        self,
        request: int,
        cost: Decimal | None,
        generation: str | None,
        model: str | None = None,
    ) -> None:
        """Write down what a request has cost, also when the reply is just being cancelled.

        `model` is the one that has answered, if it may be another than was reserved for.
        """
        task = asyncio.create_task(self._store(request, cost, generation, model))
        self._settling.add(task)
        task.add_done_callback(self._settling.discard)
        await asyncio.shield(task)

    async def _store(
        self,
        request: int,
        cost: Decimal | None,
        generation: str | None,
        model: str | None,
    ) -> None:
        try:
            async with self._engine.begin() as db:
                await repository.store_cost(db, request, cost, generation, model)
        except (DBAPIError, PoolTimeout) as error:
            # What was reserved for it stays taken.
            log.warning("Could not store a cost: %s", type(error).__name__)

    async def tend(self) -> None:
        """Ask for the costs of the requests that broke off: the provider knows them some seconds later."""
        while self._billing:
            try:
                await self._look_up_costs(self._billing)
            except (DBAPIError, PoolTimeout) as error:
                log.warning("Could not look up costs: %s", type(error).__name__)
            await asyncio.sleep(LOOK_UP_EVERY)

    async def _look_up_costs(self, billing: Billing) -> None:
        async with self._engine.connect() as db:
            unknown = await repository.some_without_cost(db)
        for request in unknown:
            if found := await billing.look_up(request.generation):
                await self._store(
                    request.key, found.cost, request.generation, found.model
                )

    async def shut_down(self) -> None:
        """Wait until the costs that are being written down are stored."""
        await asyncio.gather(*self._settling, return_exceptions=True)


class _MeteredModel(WrapperModel):
    """Pays for each request of one reply."""

    def __init__(
        self,
        wrapped: Model,
        spending: Spending,
        billing: Billing,
        owner: UUID,
        reply_key: int,
        first: int,
        silent: str | None,
    ):
        super().__init__(wrapped)
        self._silent = silent
        self._spending = spending
        self._billing = billing
        self._owner = owner
        self._reply_key = reply_key
        self._first: int | None = first

    @asynccontextmanager
    async def request_stream(
        self,
        messages: list[ModelMessage],
        model_settings: ModelSettings | None,
        model_request_parameters: ModelRequestParameters,
        run_context: RunContext[Any] | None = None,
    ) -> AsyncGenerator[StreamedResponse]:
        request, self._first = self._first, None
        if request is None:
            # The model goes on after a search of the service, or corrects a call with wrong arguments.
            request = await self._spending.reserve_another(
                self._owner, self._reply_key, length_of(messages), self._silent
            )
        bill = self._billing.open()
        answer = failure = None
        try:
            async with self.wrapped.request_stream(
                messages, model_settings, model_request_parameters, run_context
            ) as answer:
                yield answer
        except Exception as error:
            failure = error
            raise
        finally:
            if answer:
                bill.take(answer)
            else:
                bill.fail(failure)
            await self._spending.settle(request, bill.cost, bill.generation, bill.model)
