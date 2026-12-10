"""Remember accepted task operations so a retried upload returns its first outcome."""

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Not published: PowerSync never replicates the operation log.
    op.execute(
        """
        CREATE TABLE task_operations (
            owner_id uuid NOT NULL,
            id uuid NOT NULL,
            status text NOT NULL CHECK (status IN ('pending', 'applied', 'rejected')),
            accepted_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (owner_id, id)
        );
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE task_operations;")
