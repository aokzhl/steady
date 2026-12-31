import os

import pytest
from alembic import command
from alembic.config import Config
from alembic.util import CommandError
from conftest import FOCUS_ROOT


def test_alembic_refuses_to_compare_the_database_with_no_description(
    database_url, monkeypatch
):
    """`check` compares as `revision --autogenerate` does, and would write no migration."""
    monkeypatch.setenv("FOCUS_DATABASE_URL", database_url)
    with pytest.raises(CommandError, match="does not provide a MetaData object"):
        command.check(Config(os.path.join(FOCUS_ROOT, "alembic.ini")))
