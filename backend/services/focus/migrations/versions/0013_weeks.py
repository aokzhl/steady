"""Occurrences of a week, skipped weeks and the end of a series."""

from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE task_occurrences
            ADD COLUMN skipped boolean NOT NULL DEFAULT false,
            DROP CONSTRAINT task_occurrences_period_check,
            DROP CONSTRAINT ck_task_occurrences_series_schedule,
            ADD CONSTRAINT ck_task_occurrences_period CHECK (period IN ('day', 'week')),
            -- A week is named by its Monday.
            ADD CONSTRAINT ck_task_occurrences_week
                CHECK (period IS DISTINCT FROM 'week' OR extract(isodow FROM source_on) = 1),
            -- Without a day is a week whose day is not chosen, or the last occurrence of a series.
            ADD CONSTRAINT ck_task_occurrences_series_schedule
                CHECK (period IS NULL
                    OR (planned_time IS NULL AND parent_occurrence_id IS NULL)),
            ADD CONSTRAINT ck_task_occurrences_skipped
                CHECK (NOT skipped OR (NOT completed AND period IS DISTINCT FROM 'day'
                    AND parent_occurrence_id IS NULL));

        ALTER PUBLICATION powersync DROP TABLE task_occurrences;
        ALTER PUBLICATION powersync ADD TABLE task_occurrences (
            id, task_id, owner_id, parent_occurrence_id, period, source_on, time_zone,
            scheduled_on, planned_time, completed, completed_at, skipped, schedule_revision,
            completed_revision
        );
        """
    )


def downgrade() -> None:
    # The weeks stay as occurrences of a one-off task, on their Monday without a day of their own. The
    # rules stay too: the clients of the revision before read what they do not know as no days.
    op.execute(
        """
        UPDATE task_occurrences SET scheduled_on = source_on
        WHERE period IS NOT NULL AND scheduled_on IS NULL;
        UPDATE task_occurrences SET period = NULL, source_on = NULL WHERE period = 'week';

        ALTER PUBLICATION powersync DROP TABLE task_occurrences;
        ALTER PUBLICATION powersync ADD TABLE task_occurrences (
            id, task_id, owner_id, parent_occurrence_id, period, source_on, time_zone,
            scheduled_on, planned_time, completed, completed_at, schedule_revision,
            completed_revision
        );
        ALTER TABLE task_occurrences
            DROP CONSTRAINT ck_task_occurrences_skipped,
            DROP CONSTRAINT ck_task_occurrences_series_schedule,
            DROP CONSTRAINT ck_task_occurrences_week,
            DROP CONSTRAINT ck_task_occurrences_period,
            ADD CONSTRAINT task_occurrences_period_check CHECK (period = 'day'),
            ADD CONSTRAINT ck_task_occurrences_series_schedule
                CHECK (period IS NULL
                    OR (scheduled_on IS NOT NULL AND planned_time IS NULL
                        AND parent_occurrence_id IS NULL)),
            DROP COLUMN skipped;
        """
    )
