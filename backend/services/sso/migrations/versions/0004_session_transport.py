"""Preserve native sessions and record the transport for new sessions."""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade() -> None:
    op.add_column(
        "device_sessions",
        sa.Column("transport", sa.Text(), nullable=False, server_default="native"),
    )
    op.create_check_constraint(
        "ck_device_session_transport",
        "device_sessions",
        "transport IN ('native', 'web')",
    )
    op.create_table(
        "spent_refresh_tokens",
        sa.Column("digest", sa.Text(), primary_key=True),
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(
                "device_sessions.id", ondelete="CASCADE", onupdate="RESTRICT"
            ),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_spent_refresh_tokens_session_id", "spent_refresh_tokens", ["session_id"]
    )


def downgrade() -> None:
    op.drop_table("spent_refresh_tokens")
    op.drop_constraint("ck_device_session_transport", "device_sessions", type_="check")
    op.drop_column("device_sessions", "transport")
