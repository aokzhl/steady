"""The model that has kept silent in a reply: another try begins with the second one."""

from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade() -> None:
    op.execute("ALTER TABLE replies ADD COLUMN silent_model text")


def downgrade() -> None:
    op.execute("ALTER TABLE replies DROP COLUMN silent_model")
