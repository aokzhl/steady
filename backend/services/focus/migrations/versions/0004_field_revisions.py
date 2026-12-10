"""Accept field changes by revision: replicate the completion revision, keep outcomes."""

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- A client records the revision it saw as the expected revision of its change.
        ALTER PUBLICATION powersync SET TABLE
            tasks (id, owner_id, title),
            task_occurrences
                (id, task_id, owner_id, scheduled_on, completed, completed_revision);

        -- A retry returns the revisions or the confirmed value of the first answer.
        ALTER TABLE task_operations
            DROP CONSTRAINT task_operations_status_check,
            ADD CONSTRAINT task_operations_status_check
                CHECK (status IN ('pending', 'applied', 'rejected', 'conflict')),
            ADD COLUMN result jsonb;
        -- Creations logged before field revisions answered without them.
        UPDATE task_operations SET result = '{"revisions": {}}' WHERE status = 'applied';
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DELETE FROM task_operations WHERE status = 'conflict';
        ALTER TABLE task_operations
            DROP COLUMN result,
            DROP CONSTRAINT task_operations_status_check,
            ADD CONSTRAINT task_operations_status_check
                CHECK (status IN ('pending', 'applied', 'rejected'));
        ALTER PUBLICATION powersync SET TABLE
            tasks (id, owner_id, title),
            task_occurrences (id, task_id, owner_id, scheduled_on, completed);
        """
    )
