import os
import subprocess
import sys

from conftest import ASSISTANT_ROOT


def test_the_migrations_see_the_tables_of_every_feature(database_url):
    # A process of its own, as a developer runs it: the tests have already imported every feature,
    # which would hide a table missing in `assistant.tables`.
    checked = subprocess.run(
        [sys.executable, "-m", "alembic", "check"],
        cwd=ASSISTANT_ROOT,
        env={**os.environ, "ASSISTANT_DATABASE_URL": database_url},
        capture_output=True,
        text=True,
    )
    assert checked.returncode == 0, checked.stdout + checked.stderr
