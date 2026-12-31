import os
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from conftest import SSO_ROOT, check_models, migrate
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, make_url, text

from sso.accounts.service import hash_password
from sso.app import create_app
from sso.sessions.service import digest


def test_accounts_and_sessions_of_the_previous_schema_keep_working(
    database_url, mailbox, signing_key
):
    name = f"sso_{uuid4().hex}"
    admin = create_engine(database_url, isolation_level="AUTOCOMMIT")
    url = make_url(database_url).set(database=name).render_as_string(False)
    with admin.connect() as connection:
        connection.execute(text(f"CREATE DATABASE {name}"))
    previous = create_engine(url)
    try:
        migrate(url, "0004")
        account = {
            "id": uuid4(),
            "email": "before@example.test",
            # Shorter than a new password may be.
            "password_hash": hash_password("short"),
        }
        with previous.begin() as connection:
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
                    "digest": digest("refresh-before"),
                    "expires": datetime.now(UTC) + timedelta(days=1),
                },
            )
        migrate(url)
        check_models(url)
        with TestClient(create_app(url, mail=mailbox)) as client:
            renewed = client.post(
                "/sessions/refresh", json={"refresh_token": "refresh-before"}
            )
            assert renewed.status_code == 200
            signed_in = client.post(
                "/sessions", json={"email": account["email"], "password": "short"}
            )
            assert signed_in.status_code == 200
    finally:
        previous.dispose()
        with admin.connect() as connection:
            connection.execute(text(f"DROP DATABASE {name} WITH (FORCE)"))
        admin.dispose()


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
