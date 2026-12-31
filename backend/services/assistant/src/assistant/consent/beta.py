"""The accounts of sso that may use the Assistant, for the command that changes the list."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import Connection, Row, delete, select
from sqlalchemy.dialects.postgresql import insert

from assistant.consent.tables import beta_accounts


def accounts(db: Connection) -> Sequence[Row]:
    return db.execute(select(beta_accounts).order_by(beta_accounts.c.added_at)).all()


def let_in(db: Connection, account: UUID) -> None:
    db.execute(insert(beta_accounts).values(owner_id=account).on_conflict_do_nothing())


def take_out(db: Connection, account: UUID) -> bool:
    """False if it is not in the beta."""
    gone = db.execute(delete(beta_accounts).where(beta_accounts.c.owner_id == account))
    return gone.rowcount > 0
