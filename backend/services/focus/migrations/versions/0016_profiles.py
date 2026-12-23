"""The name of the profile of an account."""

from alembic import op

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE profiles (
            -- UUIDv5 of the owner, so an account has one (focus.task_tables).
            id uuid PRIMARY KEY,
            owner_id uuid NOT NULL UNIQUE,
            version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
            -- NULL is no name.
            display_name text CHECK (char_length(display_name) BETWEEN 1 AND 48),
            display_name_revision bigint NOT NULL DEFAULT 1 CHECK (display_name_revision > 0)
        );

        ALTER PUBLICATION powersync ADD TABLE profiles (
            id, owner_id, display_name, display_name_revision
        );
        """
    )
    # Environments without PowerSync have no replication role to grant.
    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'powersync') THEN
                GRANT SELECT ON profiles TO powersync;
            END IF;
        END
        $$;
        """
    )


def downgrade() -> None:
    # The names go with their table.
    op.execute(
        """
        ALTER PUBLICATION powersync DROP TABLE profiles;
        DROP TABLE profiles;
        """
    )
