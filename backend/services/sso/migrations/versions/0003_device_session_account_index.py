"""Index device sessions by account and make the foreign-key actions explicit."""

from alembic import op

revision = "0003"
down_revision = "0002"

constraint = "device_sessions_account_id_fkey"


def upgrade() -> None:
    op.create_index(
        "ix_device_sessions_account_id",
        "device_sessions",
        ["account_id"],
        if_not_exists=True,
    )
    op.drop_constraint(constraint, "device_sessions", type_="foreignkey")
    op.create_foreign_key(
        constraint,
        "device_sessions",
        "accounts",
        ["account_id"],
        ["id"],
        ondelete="RESTRICT",
        onupdate="RESTRICT",
    )


def downgrade() -> None:
    op.drop_constraint(constraint, "device_sessions", type_="foreignkey")
    op.create_foreign_key(
        constraint, "device_sessions", "accounts", ["account_id"], ["id"]
    )
    op.drop_index("ix_device_sessions_account_id", table_name="device_sessions")
