"""The priority of a task, accepted through the registry as a group of its own."""

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- NULL is «Без приоритета», which every task before this revision has.
        ALTER TABLE tasks
            ADD COLUMN priority text
                CHECK (priority IN ('highest', 'high', 'medium', 'low', 'lowest')),
            ADD COLUMN priority_revision bigint NOT NULL DEFAULT 1
                CHECK (priority_revision > 0);

        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, created_at, title_revision, priority_revision
        );
        """
    )


def downgrade() -> None:
    op.execute(
        """
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE
            tasks (id, owner_id, title, created_at, title_revision);
        ALTER TABLE tasks
            DROP COLUMN priority_revision,
            DROP COLUMN priority;
        """
    )
