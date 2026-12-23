from os import environ

from sqlalchemy import Engine, create_engine


def database_url() -> str:
    return environ["SSO_DATABASE_URL"]


def open_database(url: str) -> Engine:
    return create_engine(
        url,
        # Errors in the log would otherwise quote emails and digests.
        hide_parameters=True,
        connect_args={"connect_timeout": 2, "options": "-c statement_timeout=2000"},
        pool_pre_ping=True,
        pool_timeout=2,
    )
