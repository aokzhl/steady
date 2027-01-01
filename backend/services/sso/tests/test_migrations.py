import os
import subprocess
import sys
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from conftest import SSO_ROOT, app_with, check_models, migrate
from fastapi.testclient import TestClient
from provider_app import App, gmail, other_email
from sqlalchemy import create_engine, make_url, text

from sso.accounts.service import hash_password
from sso.sessions.service import digest


@pytest.fixture
def empty_database(database_url) -> Iterator[str]:
    """Its own database, without a migration."""
    name = f"sso_{uuid4().hex}"
    admin = create_engine(database_url, isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        connection.execute(text(f"CREATE DATABASE {name}"))
    yield make_url(database_url).set(database=name).render_as_string(False)
    with admin.connect() as connection:
        connection.execute(text(f"DROP DATABASE {name} WITH (FORCE)"))
    admin.dispose()


def add_account_by_old_code(connection, email, password) -> None:
    """An account with a session, in the words of the code before Google."""
    account = {
        "id": uuid4(),
        "email": email,
        "password_hash": hash_password(password),
    }
    connection.execute(
        text(
            "INSERT INTO accounts (id, email, password_hash, confirmed) "
            "VALUES (:id, :email, :password_hash, true)"
        ),
        account,
    )
    connection.execute(
        text(
            "INSERT INTO device_sessions "
            "(id, account_id, transport, refresh_digest, expires_at) "
            "VALUES (:id, :account, 'native', :digest, :expires)"
        ),
        {
            "id": uuid4(),
            "account": account["id"],
            "digest": digest(f"refresh of {email}"),
            "expires": datetime.now(UTC) + timedelta(days=1),
        },
    )


@pytest.mark.parametrize("revision", ["0004", "0005"])
def test_accounts_and_sessions_of_a_previous_schema_keep_working(
    empty_database, mailbox, signing_key, revision
):
    migrate(empty_database, revision)
    database = create_engine(empty_database)
    with database.begin() as connection:
        # Shorter than a new password may be.
        add_account_by_old_code(connection, "before@example.test", "short")
        before = connection.execute(text("SELECT * FROM accounts")).all()
    migrate(empty_database)
    check_models(empty_database)
    with database.begin() as connection:
        assert connection.execute(text("SELECT * FROM accounts")).all() == before
        # The old code still answers for a while after the migration.
        add_account_by_old_code(connection, "after@example.test", "short")
    with TestClient(app_with(empty_database, mail=mailbox)) as client:
        for email in ("before@example.test", "after@example.test"):
            renewed = client.post(
                "/sessions/refresh", json={"refresh_token": f"refresh of {email}"}
            )
            assert renewed.status_code == 200
            signed_in = client.post(
                "/sessions", json={"email": email, "password": "short"}
            )
            assert signed_in.status_code == 200
    database.dispose()


def test_the_migration_for_google_can_be_taken_back(
    empty_database, google, mailbox, signing_key
):
    migrate(empty_database)
    with TestClient(app_with(empty_database, mail=mailbox)) as client:
        app = App(client)
        app.create(app.sign_in(**gmail()).json()["pending"])
        other = app.sign_in(**other_email()).json()
        assert app.request_email_code(other["pending"]).status_code == 202
    migrate(empty_database, "-1")
    database = create_engine(empty_database)
    with database.connect() as connection:
        # The account without a password stays, and a code from a letter gives it one.
        accounts = connection.execute(text("SELECT count(*) FROM accounts"))
        assert accounts.scalar_one() == 1
        codes = connection.execute(text("SELECT count(*) FROM email_codes"))
        assert codes.scalar_one() == 0
    database.dispose()
    migrate(empty_database)
    check_models(empty_database)


def test_the_migrations_see_the_tables_of_every_feature(database_url):
    # A process of its own, as a developer runs it: the tests have already imported every feature,
    # which would hide a table missing in `sso.tables`.
    checked = subprocess.run(
        [sys.executable, "-m", "alembic", "check"],
        cwd=SSO_ROOT,
        env={**os.environ, "SSO_DATABASE_URL": database_url},
        capture_output=True,
        text=True,
    )
    assert checked.returncode == 0, checked.stdout + checked.stderr
