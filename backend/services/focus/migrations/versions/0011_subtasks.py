"""The parent of a task and of its occurrence: one level of subtasks."""

from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- NULL is a task of its own, as every task before this revision is. A client from before
        -- subtasks deletes a task for good without a word about them: they go with it.
        ALTER TABLE tasks
            ADD COLUMN parent_id uuid REFERENCES tasks (id) ON DELETE CASCADE,
            ADD CONSTRAINT ck_tasks_subtask_project
                CHECK (parent_id IS NULL OR project_id IS NULL);
        CREATE INDEX ix_tasks_parent_id ON tasks (parent_id);

        ALTER TABLE task_occurrences
            ADD COLUMN parent_occurrence_id uuid
                REFERENCES task_occurrences (id) ON DELETE CASCADE,
            ADD CONSTRAINT ck_task_occurrences_subtask_schedule
                CHECK (parent_occurrence_id IS NULL
                    OR (scheduled_on IS NULL AND planned_time IS NULL));
        CREATE INDEX ix_task_occurrences_parent_occurrence_id
            ON task_occurrences (parent_occurrence_id);

        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, note, project_id, parent_id, created_at, deleted_at,
            title_revision, priority_revision, note_revision, project_revision,
            deleted_revision
        );
        ALTER PUBLICATION powersync DROP TABLE task_occurrences;
        ALTER PUBLICATION powersync ADD TABLE task_occurrences (
            id, task_id, owner_id, parent_occurrence_id, scheduled_on, planned_time, completed,
            completed_at, schedule_revision, completed_revision
        );
        """
    )


def downgrade() -> None:
    # The subtasks stay, as tasks of their own without a project and a day.
    op.execute(
        """
        ALTER PUBLICATION powersync DROP TABLE task_occurrences;
        ALTER PUBLICATION powersync ADD TABLE task_occurrences (
            id, task_id, owner_id, scheduled_on, planned_time, completed, completed_at,
            schedule_revision, completed_revision
        );
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, note, project_id, created_at, deleted_at,
            title_revision, priority_revision, note_revision, project_revision,
            deleted_revision
        );
        ALTER TABLE task_occurrences
            DROP CONSTRAINT ck_task_occurrences_subtask_schedule,
            DROP COLUMN parent_occurrence_id;
        ALTER TABLE tasks
            DROP CONSTRAINT ck_tasks_subtask_project,
            DROP COLUMN parent_id;
        """
    )
