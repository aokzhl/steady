"""The repeat of a task and the occurrences of a series, one row for a day."""

from alembic import op

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- NULL is a one-off task, as every task before this revision is. The registry checks the
        -- form of the rule (`focus.recurrence`).
        ALTER TABLE tasks
            ADD COLUMN recurrence text,
            ADD COLUMN recurrence_revision bigint NOT NULL DEFAULT 1
                CHECK (recurrence_revision > 0),
            ADD CONSTRAINT ck_tasks_subtask_recurrence
                CHECK (parent_id IS NULL OR recurrence IS NULL);

        -- An occurrence of a series is of one day of its rule, whatever day it was moved to. The
        -- time zone is the one of the device that wrote the row first; NULL is an earlier client.
        ALTER TABLE task_occurrences
            ADD COLUMN period text CHECK (period = 'day'),
            ADD COLUMN source_on date,
            ADD COLUMN time_zone text,
            ADD CONSTRAINT ck_task_occurrences_source
                CHECK ((period IS NULL) = (source_on IS NULL)),
            ADD CONSTRAINT ck_task_occurrences_series_schedule
                CHECK (period IS NULL
                    OR (scheduled_on IS NOT NULL AND planned_time IS NULL
                        AND parent_occurrence_id IS NULL));
        CREATE UNIQUE INDEX uq_task_occurrences_source
            ON task_occurrences (task_id, period, source_on) WHERE period IS NOT NULL;

        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, note, project_id, parent_id, recurrence, created_at,
            deleted_at, title_revision, priority_revision, note_revision, project_revision,
            recurrence_revision, deleted_revision
        );
        ALTER PUBLICATION powersync DROP TABLE task_occurrences;
        ALTER PUBLICATION powersync ADD TABLE task_occurrences (
            id, task_id, owner_id, parent_occurrence_id, period, source_on, time_zone,
            scheduled_on, planned_time, completed, completed_at, schedule_revision,
            completed_revision
        );
        """
    )


def downgrade() -> None:
    # The marked and the moved days stay, as occurrences of a one-off task. A series nobody marked
    # has none, and no client shows a task without an occurrence: it gets the first day of its rule.
    op.execute(
        """
        INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on)
        SELECT gen_random_uuid(), t.id, t.owner_id, (t.recurrence::jsonb -> 0 ->> 'from')::date
        FROM tasks t
        WHERE t.recurrence IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM task_occurrences o WHERE o.task_id = t.id);

        ALTER PUBLICATION powersync DROP TABLE task_occurrences;
        ALTER PUBLICATION powersync ADD TABLE task_occurrences (
            id, task_id, owner_id, parent_occurrence_id, scheduled_on, planned_time, completed,
            completed_at, schedule_revision, completed_revision
        );
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, note, project_id, parent_id, created_at, deleted_at,
            title_revision, priority_revision, note_revision, project_revision,
            deleted_revision
        );
        ALTER TABLE task_occurrences
            DROP CONSTRAINT ck_task_occurrences_series_schedule,
            DROP CONSTRAINT ck_task_occurrences_source,
            DROP COLUMN time_zone,
            DROP COLUMN source_on,
            DROP COLUMN period;
        ALTER TABLE tasks
            DROP CONSTRAINT ck_tasks_subtask_recurrence,
            DROP COLUMN recurrence_revision,
            DROP COLUMN recurrence;
        """
    )
