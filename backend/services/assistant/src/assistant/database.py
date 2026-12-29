from os import environ

from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine


def database_url() -> str:
    return environ["ASSISTANT_DATABASE_URL"]


def open_database(url: str) -> AsyncEngine:
    return create_async_engine(
        url,
        connect_args={"connect_timeout": 2, "options": "-c statement_timeout=2000"},
        pool_pre_ping=True,
        pool_timeout=2,
        # The parameters hold what people have written, and an error goes to the log.
        hide_parameters=True,
    )
