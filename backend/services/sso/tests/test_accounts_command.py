"""`python -m sso.accounts`, as the team runs it on the server."""

import os
import subprocess
import sys
from uuid import UUID, uuid4


def accounts(database_url, *arguments, password=""):
    return subprocess.run(
        [sys.executable, "-m", "sso.accounts", *arguments],
        env={**os.environ, "PYTHONPATH": "src", "SSO_DATABASE_URL": database_url},
        input=password,
        capture_output=True,
        text=True,
    )


def test_the_id_of_an_account_is_found_by_its_email(database_url):
    email = f"{uuid4()}@steady.test"
    unknown = accounts(database_url, "--id", email)
    assert (unknown.returncode, unknown.stdout) == (1, "")
    created = accounts(database_url, "--password-stdin", email, password="secret\n")
    assert created.returncode == 0, created.stderr
    found = accounts(database_url, "--id", email.upper())
    assert UUID(found.stdout.strip()) == UUID(created.stdout.strip())
