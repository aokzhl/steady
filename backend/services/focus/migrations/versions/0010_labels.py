"""Labels of an account and their links with tasks, accepted through the registry."""

from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE labels (
            id uuid PRIMARY KEY,
            owner_id uuid NOT NULL,
            -- Names may repeat: two devices can create the same one offline.
            name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
            -- The name of a colour of the palette; NULL is «Без цвета».
            color text,
            created_at timestamptz NOT NULL DEFAULT now(),
            -- NULL is a label that is not deleted.
            deleted_at timestamptz,
            version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
            name_revision bigint NOT NULL DEFAULT 1 CHECK (name_revision > 0),
            color_revision bigint NOT NULL DEFAULT 1 CHECK (color_revision > 0),
            deleted_revision bigint NOT NULL DEFAULT 1 CHECK (deleted_revision > 0)
        );
        CREATE INDEX ix_labels_owner_id ON labels (owner_id);

        -- The id comes from the pair, so a task has a label once. A client from before labels
        -- deletes a task for good without a word about its links: they go with it.
        CREATE TABLE task_labels (
            id uuid PRIMARY KEY,
            owner_id uuid NOT NULL,
            task_id uuid NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
            label_id uuid NOT NULL REFERENCES labels (id),
            version bigint NOT NULL DEFAULT 1 CHECK (version > 0)
        );
        CREATE INDEX ix_task_labels_owner_id ON task_labels (owner_id);
        CREATE INDEX ix_task_labels_task_id ON task_labels (task_id);
        CREATE INDEX ix_task_labels_label_id ON task_labels (label_id);

        ALTER PUBLICATION powersync ADD TABLE labels (
            id, owner_id, name, color, created_at, deleted_at,
            name_revision, color_revision, deleted_revision
        );
        ALTER PUBLICATION powersync ADD TABLE task_labels (
            id, owner_id, task_id, label_id
        );
        """
    )
    # Environments without PowerSync have no replication role to grant.
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'powersync') THEN
                GRANT SELECT ON labels, task_labels TO powersync;
            END IF;
        END
        $$;
        """
    )


def downgrade() -> None:
    # The tasks stay, all of them without labels.
    op.execute(
        """
        ALTER PUBLICATION powersync DROP TABLE task_labels;
        ALTER PUBLICATION powersync DROP TABLE labels;
        DROP TABLE task_labels;
        DROP TABLE labels;
        """
    )
