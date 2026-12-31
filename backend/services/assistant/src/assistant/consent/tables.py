from sqlalchemy import (
    ARRAY,
    Column,
    DateTime,
    Table,
    Text,
    Uuid,
    func,
)

from assistant.core.database import metadata

# The accounts of sso that may use the Assistant. `assistant.beta` changes the list.
beta_accounts = Table(
    "beta_accounts",
    metadata,
    Column("owner_id", Uuid, primary_key=True),
    Column(
        "added_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    ),
)

# The consent of an account that has not taken it back: to which version of the text, and whom it named.
consents = Table(
    "consents",
    metadata,
    Column("owner_id", Uuid, primary_key=True),
    Column("version", Text, nullable=False),
    Column("recipients", ARRAY(Text), nullable=False),
    Column("given_at", DateTime(timezone=True), nullable=False),
)
