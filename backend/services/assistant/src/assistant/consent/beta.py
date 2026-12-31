"""The accounts of sso that may use the Assistant, for the command that changes the list."""

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import Engine, Row

from assistant.consent import repository


def accounts(engine: Engine) -> Sequence[Row]:
    with engine.begin() as db:
        return repository.accounts_of_beta(db)


def let_in(engine: Engine, account: UUID) -> None:
    with engine.begin() as db:
        repository.add_to_beta(db, account)


def take_out(engine: Engine, account: UUID) -> bool:
    """False if it is not in the beta."""
    with engine.begin() as db:
        return repository.delete_from_beta(db, account)
