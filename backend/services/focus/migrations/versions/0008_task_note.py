"""The note of a task, accepted through the registry as a group of its own."""

from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        -- A Markdown subset; NULL is no note, as every task before this revision has.
        ALTER TABLE tasks
            ADD COLUMN note text CHECK (char_length(note) <= 50000),
            ADD COLUMN note_revision bigint NOT NULL DEFAULT 1
                CHECK (note_revision > 0);

        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, note, created_at, deleted_at,
            title_revision, priority_revision, note_revision, deleted_revision
        );
        """
    )


def downgrade() -> None:
    op.execute(
        """
        ALTER PUBLICATION powersync DROP TABLE tasks;
        ALTER PUBLICATION powersync ADD TABLE tasks (
            id, owner_id, title, priority, created_at, deleted_at,
            title_revision, priority_revision, deleted_revision
        );
        ALTER TABLE tasks
            DROP COLUMN note_revision,
            DROP COLUMN note;
        """
    )
