from alembic import context
from sqlalchemy import create_engine, pool

from focus.core.settings import database_url

# Focus describes its tables for `POST /task-changes`, not for Alembic. Without metadata `--autogenerate`
# refuses to work; an empty one would make it propose to drop every table.
target_metadata = None

if context.is_offline_mode():
    context.configure(
        url=database_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()
else:
    engine = create_engine(database_url(), poolclass=pool.NullPool)
    with engine.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()
    engine.dispose()
