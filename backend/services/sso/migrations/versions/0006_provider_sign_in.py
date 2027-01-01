"""Store links with Google, the sign-ins through it in progress, and codes for its emails."""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade() -> None:
    # First, as the code that still answers also takes the codes before the accounts. The other way
    # round the two could wait for each other.
    op.drop_constraint("ck_email_code_purpose", "email_codes", type_="check")
    op.create_check_constraint(
        "ck_email_code_purpose",
        "email_codes",
        "purpose IN ('confirm_email', 'reset_password', 'provider_sign_in')",
    )
    op.create_table(
        "provider_links",
        sa.Column(
            "account_id",
            sa.Uuid(),
            sa.ForeignKey("accounts.id", ondelete="RESTRICT", onupdate="RESTRICT"),
            primary_key=True,
        ),
        sa.Column("provider", sa.Text(), primary_key=True),
        sa.Column("subject", sa.Text(), nullable=False),
        sa.Column("email", sa.Text()),
        sa.Column("linked_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint(
            "provider", "subject", name="uq_provider_links_provider_subject"
        ),
        sa.CheckConstraint("provider IN ('google')", name="ck_provider_links_provider"),
    )
    op.create_table(
        "provider_sign_ins",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("provider", sa.Text(), nullable=False),
        sa.Column("app", sa.Text(), nullable=False),
        sa.Column("code_challenge", sa.String(43), nullable=False),
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(
                "device_sessions.id", ondelete="CASCADE", onupdate="RESTRICT"
            ),
        ),
        sa.Column("step", sa.Text(), nullable=False),
        sa.Column("digest", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("nonce", sa.Text()),
        sa.Column("provider_verifier", sa.Text()),
        sa.Column("refusal", sa.Text()),
        sa.Column("subject", sa.Text()),
        sa.Column("email", sa.Text()),
        sa.Column(
            "email_proved", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
        sa.CheckConstraint(
            "provider IN ('google')", name="ck_provider_sign_ins_provider"
        ),
        sa.CheckConstraint(
            "step IN ('browser', 'checking', 'returned', 'pending')",
            name="ck_provider_sign_ins_step",
        ),
    )
    op.create_index(
        "ix_provider_sign_ins_session_id", "provider_sign_ins", ["session_id"]
    )
    op.create_index(
        "ix_provider_sign_ins_expires_at", "provider_sign_ins", ["expires_at"]
    )


def downgrade() -> None:
    op.execute("DELETE FROM email_codes WHERE purpose = 'provider_sign_in'")
    op.drop_constraint("ck_email_code_purpose", "email_codes", type_="check")
    op.create_check_constraint(
        "ck_email_code_purpose",
        "email_codes",
        "purpose IN ('confirm_email', 'reset_password')",
    )
    op.drop_table("provider_sign_ins")
    op.drop_table("provider_links")
