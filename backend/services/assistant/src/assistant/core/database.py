from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import MetaData
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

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


def database(request: Request) -> AsyncEngine:
    return request.app.state.database


Database = Annotated[AsyncEngine, Depends(database)]
