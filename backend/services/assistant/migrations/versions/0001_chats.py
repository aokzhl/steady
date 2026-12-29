"""Store chats, the replies in them with their events, and the messages of the model."""

import sqlalchemy as sa
from alembic import op

revision = "0001"
down_revision = None


def upgrade() -> None:
    op.create_table(
        "chats",
        sa.Column("key", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("owner_id", "id", name="uq_chats_owner_id_id"),
    )
    op.create_table(
        "replies",
        sa.Column("key", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "chat_key",
            sa.BigInteger(),
            sa.ForeignKey("chats.key", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("request_digest", sa.Text(), nullable=False),
        sa.Column("message_id", sa.Text()),
        sa.Column("answer_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="running"),
        sa.Column("last_event", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("alive_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.Column(
            "events_deleted", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
        sa.UniqueConstraint("chat_key", "id", name="uq_replies_chat_key_id"),
        sa.CheckConstraint(
            "status IN ('running', 'completed', 'stopped', 'interrupted')",
            name="ck_replies_status",
        ),
        sa.CheckConstraint(
            "(status = 'running') = (finished_at IS NULL)",
            name="ck_replies_finished_at",
        ),
    )
    op.create_index(
        "uq_replies_running",
        "replies",
        ["chat_key"],
        unique=True,
        postgresql_where=sa.text("status = 'running'"),
    )
    op.create_index(
        "ix_replies_events_to_delete",
        "replies",
        ["finished_at"],
        postgresql_where=sa.text("NOT events_deleted"),
    )
    op.create_table(
        "reply_events",
        sa.Column(
            "reply_key",
            sa.BigInteger(),
            sa.ForeignKey("replies.key", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("number", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("data", sa.Text(), nullable=False),
    )
    op.create_table(
        "messages",
        sa.Column("key", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column(
            "chat_key",
            sa.BigInteger(),
            sa.ForeignKey("chats.key", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "reply_key",
            sa.BigInteger(),
            sa.ForeignKey("replies.key", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("payload", sa.Text(), nullable=False),
    )
    op.create_index("ix_messages_chat_key_key", "messages", ["chat_key", "key"])
    op.create_index("ix_messages_reply_key", "messages", ["reply_key"])


def downgrade() -> None:
    op.drop_table("messages")
    op.drop_table("reply_events")
    op.drop_table("replies")
    op.drop_table("chats")
