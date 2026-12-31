"""What the models have cost, for the command that prints it."""

from collections.abc import Sequence

from sqlalchemy import Engine, Row

from assistant.spending import repository


def by_months(engine: Engine, time_zone: str) -> Sequence[Row]:
    """The month, the model, its requests, their dollars, and how many of them the provider has told no cost of."""
    with engine.connect() as db:
        return repository.by_months(db, time_zone)
