"""Planned time and the moments of creation and completion, accepted through the registry."""

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- Rows created before this revision get the moment of the migration.
        ALTER TABLE tasks ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();

        -- NULL is «Без даты» and «без времени»; the day and the time form the group
        -- `schedule`, checked by one revision. Rows before this revision start at 1.
        ALTER TABLE task_occurrences
            ALTER COLUMN scheduled_on DROP NOT NULL,
            ADD COLUMN planned_time smallint
                CHECK (planned_time BETWEEN 0 AND 1439),
            ADD COLUMN schedule_revision bigint NOT NULL DEFAULT 1
                CHECK (schedule_revision > 0),
            -- Completions made before this revision have no known moment.
            ADD COLUMN completed_at timestamptz
                CHECK (completed_at IS NULL OR completed);

        -- Each migration republishes only its own tables, so slices that change other
        -- tables in parallel never rewrite one shared list (docs/task-sync.md).
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE
            tasks (id, owner_id, title, created_at, title_revision);
        ALTER PUBLICATION powersync DROP TABLE task_occurrences;
        ALTER PUBLICATION powersync ADD TABLE task_occurrences (
            id, task_id, owner_id, scheduled_on, planned_time, completed, completed_at,
            schedule_revision, completed_revision
        );

        -- A refusal now tells its reason; the ones logged before were all refusals.
        UPDATE task_operations SET result = '{"reason": "refused"}'
            WHERE status = 'rejected' AND result IS NULL;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        UPDATE task_operations SET result = NULL WHERE status = 'rejected';
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (id, owner_id, title);
        ALTER PUBLICATION powersync DROP TABLE task_occurrences;
        ALTER PUBLICATION powersync ADD TABLE task_occurrences
            (id, task_id, owner_id, scheduled_on, completed, completed_revision);
        DELETE FROM task_occurrences WHERE scheduled_on IS NULL;
        ALTER TABLE task_occurrences
            DROP COLUMN completed_at,
            DROP COLUMN schedule_revision,
            DROP COLUMN planned_time,
            ALTER COLUMN scheduled_on SET NOT NULL;
        ALTER TABLE tasks DROP COLUMN created_at;
        """
    )
