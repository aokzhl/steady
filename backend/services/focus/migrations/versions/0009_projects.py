"""Projects of an account and the project of a task, accepted through the registry."""

from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE projects (
            id uuid PRIMARY KEY,
            owner_id uuid NOT NULL,
            name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
            -- The name of a colour of the palette; NULL is «Без цвета».
            color text,
            archived boolean NOT NULL DEFAULT false,
            created_at timestamptz NOT NULL DEFAULT now(),
            version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
            name_revision bigint NOT NULL DEFAULT 1 CHECK (name_revision > 0),
            color_revision bigint NOT NULL DEFAULT 1 CHECK (color_revision > 0),
            archived_revision bigint NOT NULL DEFAULT 1 CHECK (archived_revision > 0)
        );
        CREATE INDEX ix_projects_owner_id ON projects (owner_id);

        -- NULL is «Без проекта», as every task before this revision is. A project is never
        -- deleted, so nothing says what its tasks would become.
        ALTER TABLE tasks
            ADD COLUMN project_id uuid REFERENCES projects (id),
            ADD COLUMN project_revision bigint NOT NULL DEFAULT 1
                CHECK (project_revision > 0);
        CREATE INDEX ix_tasks_project_id ON tasks (project_id);

        ALTER PUBLICATION powersync ADD TABLE projects (
            id, owner_id, name, color, archived, created_at,
            name_revision, color_revision, archived_revision
        );
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, note, project_id, created_at, deleted_at,
            title_revision, priority_revision, note_revision, project_revision,
            deleted_revision
        );
        """
    )
    # Environments without PowerSync have no replication role to grant.
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'powersync') THEN
                GRANT SELECT ON projects TO powersync;
            END IF;
        END
        $$;
        """
    )


def downgrade() -> None:
    # The tasks stay, all of them without a project.
    op.execute(
        """
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, note, created_at, deleted_at,
            title_revision, priority_revision, note_revision, deleted_revision
        );
        ALTER TABLE tasks
            DROP COLUMN project_revision,
            DROP COLUMN project_id;
        ALTER PUBLICATION powersync DROP TABLE projects;
        DROP TABLE projects;
        """
    )
