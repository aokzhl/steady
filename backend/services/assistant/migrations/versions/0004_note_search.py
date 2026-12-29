"""The search index: the texts of the tasks that Focus sends, in parts with their vectors.

The extension `vector` is there before this runs: only a superuser may create it (infra/assistant).
"""

from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE text_indexes (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            owner_id uuid NOT NULL UNIQUE,
            created_at timestamptz NOT NULL DEFAULT now()
        );

        CREATE TABLE indexed_texts (
            index_id bigint NOT NULL REFERENCES text_indexes ON DELETE CASCADE,
            task_id uuid NOT NULL,
            change bigint NOT NULL,
            title text,
            PRIMARY KEY (index_id, task_id)
        );

        CREATE TABLE text_parts (
            key bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            index_id bigint NOT NULL,
            task_id uuid NOT NULL,
            text text NOT NULL,
            words tsvector NOT NULL,
            vector vector,
            vector_model text,
            retry_at timestamptz NOT NULL DEFAULT now(),
            FOREIGN KEY (index_id, task_id) REFERENCES indexed_texts ON DELETE CASCADE
        );
        CREATE INDEX ix_text_parts_index_id_task_id ON text_parts (index_id, task_id);
        CREATE INDEX ix_text_parts_without_vector ON text_parts (key) WHERE vector_model IS NULL;
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE text_parts, indexed_texts, text_indexes")
