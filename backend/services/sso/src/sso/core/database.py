from collections.abc import Generator
from typing import Annotated

from fastapi import Depends
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import DeclarativeBase

from sso.core.settings import database_url


class Base(DeclarativeBase):
    """The tables of every feature share it, so that foreign keys find each other."""


def open_database(url: str) -> Engine:
    return create_engine(
        url,
        # Errors in the log would otherwise quote emails and digests.
        hide_parameters=True,
        connect_args={"connect_timeout": 2, "options": "-c statement_timeout=2000"},
        pool_pre_ping=True,
        pool_timeout=2,
    )


def shared_engine(
    url: Annotated[str, Depends(database_url, scope="lifespan")],
) -> Generator[Engine]:
    engine = open_database(url)
    try:
        yield engine
    finally:
        engine.dispose()


# Not a session: a commit after `yield` would come when the client already has its answer.
EngineDependency = Annotated[Engine, Depends(shared_engine, scope="lifespan")]
