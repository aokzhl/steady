from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import DeclarativeBase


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
