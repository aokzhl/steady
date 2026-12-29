"""Chats, the replies in them, the events of each reply, the messages the model is shown and what they cost.

A client names a chat and a reply itself, so their numbers are unique only within the account and
the chat. Nobody learns from a refusal that somebody else has used the same number.
"""

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    MetaData,
    Numeric,
    Table,
    Text,
    UniqueConstraint,
    Uuid,
    false,
    func,
    text,
)

metadata = MetaData()

chats = Table(
    "chats",
    metadata,
    Column("key", BigInteger, Identity(always=True), primary_key=True),
    Column("owner_id", Uuid, nullable=False),
    Column("id", Uuid, nullable=False),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    ),
    UniqueConstraint("owner_id", "id", name="uq_chats_owner_id_id"),
)

replies = Table(
    "replies",
    metadata,
    Column("key", BigInteger, Identity(always=True), primary_key=True),
    Column(
        "chat_key",
        BigInteger,
        ForeignKey("chats.key", ondelete="CASCADE"),
        nullable=False,
    ),
    Column("id", Uuid, nullable=False),
    # Tells a repeated request from another one under the same number.
    Column("request_digest", Text, nullable=False),
    # The message of the person that this reply answers; none when it goes on after the results of functions.
    Column("message_id", Text),
    # The message of the Assistant that the reply writes: its own number, or that of the reply it goes on from.
    Column("answer_id", Uuid, nullable=False),
    Column("status", Text, nullable=False, server_default="running"),
    Column("last_event", Integer, nullable=False, server_default="0"),
    # The process that writes the reply keeps moving this on; once it has passed, nobody writes the reply.
    Column("alive_until", DateTime(timezone=True), nullable=False),
    Column("finished_at", DateTime(timezone=True)),
    Column("events_deleted", Boolean, nullable=False, server_default=false()),
    UniqueConstraint("chat_key", "id", name="uq_replies_chat_key_id"),
    CheckConstraint(
        "status IN ('running', 'completed', 'stopped', 'interrupted')",
        name="ck_replies_status",
    ),
    CheckConstraint(
        "(status = 'running') = (finished_at IS NULL)", name="ck_replies_finished_at"
    ),
    Index(
        "uq_replies_running",
        "chat_key",
        unique=True,
        postgresql_where=text("status = 'running'"),
    ),
    Index(
        "ix_replies_events_to_delete",
        "finished_at",
        postgresql_where=text("NOT events_deleted"),
    ),
)

reply_events = Table(
    "reply_events",
    metadata,
    Column(
        "reply_key",
        BigInteger,
        ForeignKey("replies.key", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("number", Integer, primary_key=True, autoincrement=False),
    # The chunk of the AI SDK stream as it goes to the client.
    Column("data", Text, nullable=False),
)

messages = Table(
    "messages",
    metadata,
    Column("key", BigInteger, Identity(always=True), primary_key=True),
    Column(
        "chat_key",
        BigInteger,
        ForeignKey("chats.key", ondelete="CASCADE"),
        nullable=False,
    ),
    Column(
        "reply_key",
        BigInteger,
        ForeignKey("replies.key", ondelete="CASCADE"),
        nullable=False,
    ),
    # A JSON list of Pydantic AI messages. Text, because jsonb refuses the \u0000 a result may hold.
    Column("payload", Text, nullable=False),
    Index("ix_messages_chat_key_key", "chat_key", "key"),
    Index("ix_messages_reply_key", "reply_key"),
)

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
