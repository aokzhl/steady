"""Store account tasks and their occurrences for PowerSync replication."""

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE tasks (
            id uuid PRIMARY KEY,
            owner_id uuid NOT NULL,
            title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 500),
            version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
            title_revision bigint NOT NULL DEFAULT 1 CHECK (title_revision > 0)
        );
        CREATE INDEX ix_tasks_owner_id ON tasks (owner_id);

        CREATE TABLE task_occurrences (
            id uuid PRIMARY KEY,
            task_id uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
            owner_id uuid NOT NULL,
            scheduled_on date NOT NULL,
            completed boolean NOT NULL DEFAULT false,
            version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
            completed_revision bigint NOT NULL DEFAULT 1
                CHECK (completed_revision > 0)
        );
        CREATE INDEX ix_task_occurrences_owner_day
            ON task_occurrences (owner_id, scheduled_on);
        CREATE INDEX ix_task_occurrences_task_id ON task_occurrences (task_id);

        -- PowerSync receives only the fields clients read, never versions or revisions.
        CREATE PUBLICATION powersync FOR TABLE
            tasks (id, owner_id, title),
            task_occurrences (id, task_id, owner_id, scheduled_on, completed);
        """
    )
    # Environments without PowerSync have no replication role to grant.
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'powersync') THEN
                GRANT SELECT ON tasks, task_occurrences TO powersync;
            END IF;
        END
        $$;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP PUBLICATION IF EXISTS powersync;
        DROP TABLE task_occurrences;
        DROP TABLE tasks;
        """
    )
