"""The moment a task was moved to «Удалённые», accepted through the registry as a group."""

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- NULL is a task that is not deleted, as every task before this revision is.
        ALTER TABLE tasks
            ADD COLUMN deleted_at timestamptz,
            ADD COLUMN deleted_revision bigint NOT NULL DEFAULT 1
                CHECK (deleted_revision > 0);

        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, created_at, deleted_at,
            title_revision, priority_revision, deleted_revision
        );
        """
    )


def downgrade() -> None:
    # The deleted tasks are back in their lists: nothing else tells them apart.
    op.execute(
        """
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, created_at, title_revision, priority_revision
        );
        ALTER TABLE tasks
            DROP COLUMN deleted_revision,
            DROP COLUMN deleted_at;
        """
    )
