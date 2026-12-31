"""Queries to the tables of the feature. The caller opens the transaction and ends it."""

from collections.abc import Sequence
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Literal
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    Connection,
    Date,
    Interval,
    Row,
    cast,
    func,
    insert,
    select,
    update,
)
from sqlalchemy.dialects.postgresql import insert as insert_new
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.spending.tables import message_days, model_requests

BUDGET_LOCK = 336

Period = Literal["day", "month"]


def _beginning_of(
    period: Period, time_zone: str, later: int = 0
) -> ColumnElement[datetime]:
    """When the current day or month begins, or one that comes `later`."""
    here = func.date_trunc(period, func.timezone(time_zone, func.now()))
    return func.timezone(time_zone, here + cast(f"{later} {period}", Interval))


def _taken() -> ColumnElement[Decimal]:
    """The dollars of a request that count: what was reserved for it until its cost is known."""
    return func.coalesce(model_requests.c.cost, model_requests.c.reserved)


async def count_message(
    db: AsyncConnection, owner: UUID, time_zone: str, most: int
) -> bool:
    """Count one more message of today; False when there are `most` already."""
    today = cast(func.timezone(time_zone, func.now()), Date)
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
            message_days.c.messages < most,
        )
        .values(messages=message_days.c.messages + 1)
        .returning(message_days.c.messages)
    )
    return counted is not None


async def lock_budget(db: AsyncConnection) -> None:
    """Whoever adds to the spending of the month takes its turn here."""
    await db.execute(select(func.pg_advisory_xact_lock(BUDGET_LOCK)))


async def dollars_of_month(
    db: AsyncConnection, time_zone: str, may_run_for: timedelta
) -> tuple[Decimal, Decimal]:
    """What is taken of the month, and how much of it by the requests that may still run."""
    is_running = model_requests.c.cost.is_(None) & (
        model_requests.c.created_at > func.now() - may_run_for
    )
    total = func.coalesce(func.sum(_taken()), 0)
    spent, running = (
        await db.execute(
            select(
                total, func.coalesce(func.sum(_taken()).filter(is_running), 0)
            ).where(model_requests.c.created_at >= _beginning_of("month", time_zone))
        )
    ).one()
    return spent, running


async def moment_after(db: AsyncConnection, wait: timedelta) -> datetime:
    return (await db.execute(select(func.now() + wait))).scalar_one()


async def next_beginning(
    db: AsyncConnection, period: Period, time_zone: str
) -> datetime:
    """When the next day or month begins."""
    again = _beginning_of(period, time_zone, later=1)
    return (await db.execute(select(again))).scalar_one()


async def add_request(
    db: AsyncConnection,
    owner: UUID,
    reply_key: int | None,
    model: str,
    reserved: Decimal,
) -> int:
    return (
        await db.execute(
            insert(model_requests)
            .values(
                owner_id=owner,
                reply_key=reply_key,
                model=model,
                reserved=reserved,
            )
            .returning(model_requests.c.key)
        )
    ).scalar_one()


async def store_cost(
    db: AsyncConnection,
    request: int,
    cost: Decimal | None,
    generation: str | None,
    model: str | None,
) -> None:
    """Without `model` the request keeps the one it was reserved for."""
    await db.execute(
        update(model_requests)
        .where(model_requests.c.key == request)
        .values(
            cost=cost,
            generation=generation,
            model=func.coalesce(model, model_requests.c.model),
        )
    )


async def some_without_cost(db: AsyncConnection) -> Sequence[Row]:
    """Requests of the last day that the provider can be asked about by their `generation`."""
    return (
        await db.execute(
            select(model_requests.c.key, model_requests.c.generation)
            .where(
                model_requests.c.cost.is_(None),
                model_requests.c.generation.is_not(None),
                model_requests.c.created_at > func.now() - cast("1 day", Interval),
            )
            # Some may stay unknown, and must not hold up the others.
            .order_by(func.random())
            .limit(20)
        )
    ).all()


def by_months(db: Connection, time_zone: str) -> Sequence[Row]:
    """The month, the model, its requests, their dollars, and how many of them the provider has told no cost of."""
    local = func.timezone(time_zone, model_requests.c.created_at)
    month = func.to_char(local, "YYYY-MM").label("month")
    return db.execute(
        select(
            month,
            model_requests.c.model,
            func.count(),
            func.sum(_taken()),
            func.count().filter(model_requests.c.cost.is_(None)),
        )
        .group_by(month, model_requests.c.model)
        .order_by(month, model_requests.c.model)
    ).all()
