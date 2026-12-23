"""Store registrations that wait for a code, and the codes sent by email."""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade() -> None:
    op.create_table(
        "registrations",
        sa.Column("email", sa.Text(), primary_key=True),
        sa.Column("password_hash", sa.Text(), nullable=False),
        sa.Column("requested_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_registrations_requested_at", "registrations", ["requested_at"])
    op.create_table(
        "email_codes",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("email", sa.Text(), nullable=False),
        sa.Column("purpose", sa.Text(), nullable=False),
        sa.Column("digest", sa.String(64)),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "undelivered", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
        sa.CheckConstraint(
            "purpose IN ('confirm_email', 'reset_password')",
            name="ck_email_code_purpose",
        ),
    )
    op.create_index(
        "ix_email_codes_email_purpose_sent_at",
        "email_codes",
        ["email", "purpose", "sent_at"],
    )
    op.create_index("ix_email_codes_sent_at", "email_codes", ["sent_at"])


def downgrade() -> None:
    op.drop_table("email_codes")
    op.drop_table("registrations")
