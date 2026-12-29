"""Count the messages of a day and keep the cost of every request to a model."""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade() -> None:
    op.create_table(
        "message_days",
        sa.Column("owner_id", sa.Uuid(), primary_key=True),
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("messages", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_table(
        "model_requests",
        sa.Column("key", sa.BigInteger(), sa.Identity(always=True), primary_key=True),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column(
            "reply_key",
            sa.BigInteger(),
            sa.ForeignKey("replies.key", ondelete="SET NULL"),
        ),
        sa.Column("model", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("reserved", sa.Numeric(), nullable=False),
        sa.Column("cost", sa.Numeric()),
        sa.Column("generation", sa.Text()),
    )
    op.create_index("ix_model_requests_created_at", "model_requests", ["created_at"])
    op.create_index("ix_model_requests_reply_key", "model_requests", ["reply_key"])


def downgrade() -> None:
    op.drop_table("model_requests")
    op.drop_table("message_days")
