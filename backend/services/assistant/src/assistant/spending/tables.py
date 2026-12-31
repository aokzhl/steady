from sqlalchemy import (
    BigInteger,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Numeric,
    Table,
    Text,
    Uuid,
    func,
)

from assistant.core.database import metadata

# How many messages an account has sent on a day. Apart from the chats: deleting one gives no messages back.
message_days = Table(
    "message_days",
    metadata,
    Column("owner_id", Uuid, primary_key=True),
    Column("day", Date, primary_key=True),
    Column("messages", Integer, nullable=False, server_default="0"),
)

# Every request to a model that costs money, in dollars. It outlives the reply it was sent for.
model_requests = Table(
    "model_requests",
    metadata,
    Column("key", BigInteger, Identity(always=True), primary_key=True),
    Column("owner_id", Uuid, nullable=False),
    Column("reply_key", BigInteger, ForeignKey("replies.key", ondelete="SET NULL")),
    Column("model", Text, nullable=False),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    ),
    # The most it could cost. It counts until the provider has told the cost.
    Column("reserved", Numeric, nullable=False),
    Column("cost", Numeric),
    # The number of the request at the provider.
    Column("generation", Text),
    Index("ix_model_requests_created_at", "created_at"),
    Index("ix_model_requests_reply_key", "reply_key"),
)
