"""Keep who is in the beta and has agreed, and what the list of the past chats shows."""

import json

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade() -> None:
    op.create_table(
        "beta_accounts",
        sa.Column("owner_id", sa.Uuid(), primary_key=True),
        sa.Column(
            "added_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_table(
        "consents",
        sa.Column("owner_id", sa.Uuid(), primary_key=True),
        sa.Column("version", sa.Text(), nullable=False),
        sa.Column("recipients", sa.ARRAY(sa.Text()), nullable=False),
        sa.Column("given_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.add_column("chats", sa.Column("title", sa.Text()))
    op.add_column("chats", sa.Column("last_message_at", sa.DateTime(timezone=True)))
    op.add_column("chats", sa.Column("deleted_at", sa.DateTime(timezone=True)))
    _describe_chats()
    op.alter_column("chats", "title", nullable=False)
    op.alter_column(
        "chats", "last_message_at", nullable=False, server_default=sa.func.now()
    )
    op.create_index(
        "ix_chats_owner_id_last_message_at", "chats", ["owner_id", "last_message_at"]
    )


def _describe_chats() -> None:
    db = op.get_bind()
    first = db.execute(
        sa.text(
            "SELECT DISTINCT ON (chat_key) chat_key, payload, "
            "(SELECT max(finished_at) FROM replies WHERE replies.chat_key = messages.chat_key) AS last "
            "FROM messages ORDER BY chat_key, key"
        )
    ).all()
    for chat in first:
        said = json.loads(chat.payload)[0]["parts"][0].get("content")
        db.execute(
            sa.text(
                "UPDATE chats SET title = :title, last_message_at = coalesce(:last, created_at) WHERE key = :key"
            ),
            {
                "key": chat.chat_key,
                "title": " ".join(str(said).split())[:200].rstrip(),
                "last": chat.last,
            },
        )
    # Every chat began with a message.
    db.execute(sa.text("DELETE FROM chats WHERE title IS NULL"))


def downgrade() -> None:
    op.drop_index("ix_chats_owner_id_last_message_at", "chats")
    op.drop_column("chats", "deleted_at")
    op.drop_column("chats", "last_message_at")
    op.drop_column("chats", "title")
    op.drop_table("consents")
    op.drop_table("beta_accounts")
