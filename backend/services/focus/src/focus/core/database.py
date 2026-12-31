from sqlalchemy import Engine, create_engine


def open_database(url: str) -> Engine:
    return create_engine(
        url,
        connect_args={"connect_timeout": 2, "options": "-c statement_timeout=2000"},
        pool_pre_ping=True,
        pool_timeout=2,
    )
