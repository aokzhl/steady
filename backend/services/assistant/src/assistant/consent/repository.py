"""Queries to the tables of the feature. The caller opens the transaction and ends it."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import Connection, Row, Select, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.consent.tables import beta_accounts, consents


async def is_in_beta(db: AsyncConnection, owner: UUID) -> bool:
    found = await db.scalar(
        select(beta_accounts.c.owner_id).where(beta_accounts.c.owner_id == owner)
    )
    return found is not None


async def lock_given_version(db: AsyncConnection, owner: UUID) -> str | None:
    """Others may read the consent meanwhile, but not change it."""
    return await db.scalar(
        select(consents.c.version)
        .where(consents.c.owner_id == owner)
        .with_for_update(read=True)
    )


async def store_consent(
    db: AsyncConnection, owner: UUID, version: str, recipients: Sequence[str]
) -> None:
    given = {
        "version": version,
        "recipients": list(recipients),
        "given_at": func.now(),
    }
    await db.execute(
        insert(consents)
        .values(owner_id=owner, **given)
        .on_conflict_do_update(index_elements=[consents.c.owner_id], set_=given)
    )


async def delete_consent(db: AsyncConnection, owner: UUID) -> None:
    await db.execute(delete(consents).where(consents.c.owner_id == owner))


def allowed_owners(version: str) -> Select[tuple[UUID]]:
    """A subquery: the accounts of the beta that have consented to this version."""
    return (
        select(consents.c.owner_id)
        .join(beta_accounts, beta_accounts.c.owner_id == consents.c.owner_id)
        .where(consents.c.version == version)
    )


def held_owners(version: str, besides: Select[tuple[UUID]]) -> Select[tuple[UUID]]:
    """The allowed ones without `besides`, with their consents locked as in `lock_given_version`."""
    return (
        allowed_owners(version)
        .where(consents.c.owner_id.not_in(besides))
        .with_for_update(read=True, of=consents)
    )


def accounts_of_beta(db: Connection) -> Sequence[Row]:
    return db.execute(select(beta_accounts).order_by(beta_accounts.c.added_at)).all()


def add_to_beta(db: Connection, account: UUID) -> None:
    db.execute(insert(beta_accounts).values(owner_id=account).on_conflict_do_nothing())


def delete_from_beta(db: Connection, account: UUID) -> bool:
    """Whether it was there."""
    gone = db.execute(delete(beta_accounts).where(beta_accounts.c.owner_id == account))
    return gone.rowcount > 0
