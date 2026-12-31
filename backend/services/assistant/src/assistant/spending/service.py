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
from sqlalchemy import ColumnElement, Date, Interval, cast, func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as insert_new
from sqlalchemy.exc import DBAPIError
from sqlalchemy.exc import TimeoutError as PoolTimeout
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.llm.chat_model import Billing, ChatModel
from assistant.llm.length import length_of
from assistant.spending.limits import Limits
from assistant.spending.tables import message_days, model_requests

log = logging.getLogger(__name__)

BUDGET_LOCK = 336
"""Whoever adds to the spending of the month takes its turn here."""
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


def beginning_of(
    period: Literal["day", "month"], time_zone: str, later: int = 0
) -> ColumnElement[datetime]:
    """When the current day or month begins, or one that comes `later`."""
    here = func.date_trunc(period, func.timezone(time_zone, func.now()))
    return func.timezone(time_zone, here + cast(f"{later} {period}", Interval))


def taken() -> ColumnElement[Decimal]:
    """The dollars of a request that count: what was reserved for it until its cost is known."""
    return func.coalesce(model_requests.c.cost, model_requests.c.reserved)


class Spending:
    def __init__(self, engine: AsyncEngine, chat_model: ChatModel, limits: Limits):
        self._engine = engine
        self._chat_model = chat_model
        self._billing = chat_model.billing
        self._limits = limits
        self._settling: set[asyncio.Task[None]] = set()

    async def count_message(self, db: AsyncConnection, owner: UUID) -> None:
        zone = self._limits.time_zone
        today = cast(func.timezone(zone, func.now()), Date)
        await db.execute(
            insert_new(message_days)
            .values(owner_id=owner, day=today)
            .on_conflict_do_nothing()
        )
        counted = await db.scalar(
            update(message_days)
            .where(
                message_days.c.owner_id == owner,
                message_days.c.day == today,
                message_days.c.messages < self._limits.daily_messages,
            )
            .values(messages=message_days.c.messages + 1)
            .returning(message_days.c.messages)
        )
        if counted is None:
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
        await db.execute(select(func.pg_advisory_xact_lock(BUDGET_LOCK)))
        month = beginning_of("month", self._limits.time_zone)
        is_running = model_requests.c.cost.is_(None) & (
            model_requests.c.created_at > func.now() - RUNNING
        )
        total = func.coalesce(func.sum(taken()), 0)
        spent, running = (
            await db.execute(
                select(
                    total, func.coalesce(func.sum(taken()).filter(is_running), 0)
                ).where(model_requests.c.created_at >= month)
            )
        ).one()
        if spent + most > self._limits.monthly_budget:
            if spent - running + most > self._limits.monthly_budget:
                raise await self._reached(db, "monthly_budget", "month")
            # Most of what is taken for the requests that run now will be free again.
            soon = (await db.execute(select(func.now() + RUNNING))).scalar_one()
            raise LimitReached("monthly_budget", soon)
        return (
            await db.execute(
                insert(model_requests)
                .values(
                    owner_id=owner,
                    reply_key=reply_key,
                    model=model,
                    reserved=most,
                )
                .returning(model_requests.c.key)
            )
        ).scalar_one()

    async def _reached(
        self, db: AsyncConnection, limit: Limit, period: Literal["day", "month"]
    ) -> LimitReached:
        again = beginning_of(period, self._limits.time_zone, later=1)
        return LimitReached(limit, (await db.execute(select(again))).scalar_one())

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
                await db.execute(
                    update(model_requests)
                    .where(model_requests.c.key == request)
                    .values(
                        cost=cost,
                        generation=generation,
                        model=func.coalesce(model, model_requests.c.model),
                    )
                )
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
            unknown = (
                await db.execute(
                    select(model_requests.c.key, model_requests.c.generation)
                    .where(
                        model_requests.c.cost.is_(None),
                        model_requests.c.generation.is_not(None),
                        model_requests.c.created_at
                        > func.now() - cast("1 day", Interval),
                    )
                    # Some may stay unknown, and must not hold up the others.
                    .order_by(func.random())
                    .limit(20)
                )
            ).all()
        for request in unknown:
            if found := await billing.look_up(request.generation):
                await self._store(
                    request.key, found.cost, request.generation, found.model
                )

    async def shut_down(self) -> None:
        await asyncio.gather(*self._settling, return_exceptions=True)
        if self._billing:
            await self._billing.close()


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
