from collections.abc import AsyncGenerator
from typing import Annotated

from fastapi import Depends
from sqlalchemy import MetaData
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from assistant.core.settings import database_url

metadata = MetaData()
"""The tables of every feature share it, so that foreign keys find each other."""


def open_database(url: str) -> AsyncEngine:
    return create_async_engine(
        url,
        connect_args={"connect_timeout": 2, "options": "-c statement_timeout=2000"},
        pool_pre_ping=True,
        pool_timeout=2,
        # The parameters hold what people have written, and an error goes to the log.
        hide_parameters=True,
    )


async def shared_engine(
    url: Annotated[str, Depends(database_url, scope="lifespan")],
) -> AsyncGenerator[AsyncEngine]:
    engine = open_database(url)
    try:
        yield engine
    finally:
        await engine.dispose()


# Not a session: a reply streams for minutes, and would hold a connection all that time.
Database = Annotated[AsyncEngine, Depends(shared_engine, scope="lifespan")]
