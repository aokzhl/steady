"""Which accounts let the Assistant search their notes, and which texts it has not got yet."""

from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Only new tables. PowerSync replicates the ones its publication names, and these are not of clients.
    op.execute(
        """
        CREATE TABLE text_indexes (
            owner_id uuid PRIMARY KEY,
            -- The number the Assistant gave: another one is a new, empty index.
            index_id bigint NOT NULL
        );

        -- Counts the changes of a task to be sent and the sendings, so that a later one has a greater number.
        CREATE SEQUENCE text_changes;

        -- A row says that the Assistant has to hear of the task; the text itself is read when it is sent.
        CREATE TABLE unsent_texts (
            owner_id uuid NOT NULL,
            task_id uuid NOT NULL,
            change bigint NOT NULL,
            PRIMARY KEY (owner_id, task_id)
        );
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE unsent_texts, text_indexes; DROP SEQUENCE text_changes")
