"""Results of the time tools, inserted once and never changed."""

from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- A result is the history of what was done: it stays when its task goes, so nothing here
        -- refers to the tasks, and it has neither a version nor revisions.
        CREATE TABLE time_tool_results (
            id uuid PRIMARY KEY,
            owner_id uuid NOT NULL,
            session_id uuid NOT NULL,
            tool text NOT NULL CHECK (tool IN ('pomodoro', 'stopwatch', 'timer')),
            -- NULL is a session without a task.
            task_id uuid,
            occurrence_id uuid,
            -- The last title of the task its device knew.
            task_title text,
            started_at timestamptz NOT NULL,
            ended_at timestamptz NOT NULL,
            -- The IANA name of the zone the session began in.
            time_zone text NOT NULL,
            active_seconds integer NOT NULL CHECK (active_seconds >= 0),
            full_pomodoros integer NOT NULL DEFAULT 0 CHECK (full_pomodoros >= 0),
            end_reason text NOT NULL
                CHECK (end_reason IN ('stopped', 'owner_completed', 'finished')),
            -- JSON as the client wrote it (focus.time_results).
            plan text,
            segments text NOT NULL,
            CONSTRAINT ck_time_tool_results_bounds CHECK (ended_at >= started_at),
            CONSTRAINT ck_time_tool_results_occurrence
                CHECK (occurrence_id IS NULL OR task_id IS NOT NULL)
        );
        CREATE INDEX ix_time_tool_results_owner_id ON time_tool_results (owner_id);

        ALTER PUBLICATION powersync ADD TABLE time_tool_results (
            id, owner_id, session_id, tool, task_id, occurrence_id, task_title, started_at,
            ended_at, time_zone, active_seconds, full_pomodoros, end_reason, plan, segments
        );
        """
    )
    # Environments without PowerSync have no replication role to grant.
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'powersync') THEN
                GRANT SELECT ON time_tool_results TO powersync;
            END IF;
        END
        $$;
        """
    )


def downgrade() -> None:
    # The results go with their table; the tasks and their completions stay.
    op.execute(
        """
        ALTER PUBLICATION powersync DROP TABLE time_tool_results;
        DROP TABLE time_tool_results;
        """
    )
