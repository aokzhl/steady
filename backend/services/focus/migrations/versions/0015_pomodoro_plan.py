"""The pomodoro settings of a task."""

from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- NULL is no settings of its own, as every task before this revision has. The registry checks
        -- the form (`focus.pomodoro_plan`).
        ALTER TABLE tasks
            ADD COLUMN pomodoro_plan text,
            ADD COLUMN pomodoro_plan_revision bigint NOT NULL DEFAULT 1
                CHECK (pomodoro_plan_revision > 0);

        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, note, project_id, parent_id, recurrence, pomodoro_plan,
            created_at, deleted_at, title_revision, priority_revision, note_revision,
            project_revision, recurrence_revision, pomodoro_plan_revision, deleted_revision
        );
        """
    )


def downgrade() -> None:
    op.execute(
        """
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, note, project_id, parent_id, recurrence, created_at,
            deleted_at, title_revision, priority_revision, note_revision, project_revision,
            recurrence_revision, deleted_revision
        );
        ALTER TABLE tasks
            DROP COLUMN pomodoro_plan_revision,
            DROP COLUMN pomodoro_plan;
        """
    )
