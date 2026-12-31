from collections.abc import Generator
from typing import Annotated

from fastapi import Depends
from sqlalchemy import Engine, create_engine

from focus.core.settings import database_url


def open_database(url: str) -> Engine:
    return create_engine(
        url,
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


# Not a connection: a commit after `yield` would come when the client already has its answer.
EngineDependency = Annotated[Engine, Depends(shared_engine, scope="lifespan")]
