"""What sso opens at the start is shared by the requests and closed, also when the start fails."""

from collections import Counter
from unittest.mock import patch

import pytest
from conftest import app_with
from fastapi.testclient import TestClient
from sqlalchemy import Engine, event

from sso.app import create_app
from sso.core.database import open_database
from sso.mail.dependencies import mail_transport
from sso.mail.outbox import Outbox

UNREACHABLE = "postgresql+psycopg://sso:test@127.0.0.1:1/sso"


@pytest.fixture
def resources(monkeypatch):
    """Counts what was opened and closed."""
    seen = Counter()

    def opened(name, make):
        def count(*arguments):
            seen[f"{name} opened"] += 1
            return make(*arguments)

        return count

    def disposed(_engine):
        seen["database closed"] += 1

    close = Outbox.close

    def close_outbox(outbox):
        close(outbox)
        seen["outbox closed"] += 1

    event.listen(Engine, "engine_disposed", disposed)
    monkeypatch.setattr(Outbox, "close", close_outbox)
    with (
        patch("sso.core.database.open_database", opened("database", open_database)),
        patch("sso.mail.dependencies.Outbox", opened("outbox", Outbox)),
    ):
        yield seen
    event.remove(Engine, "engine_disposed", disposed)


def test_requests_share_what_the_start_opened_until_the_stop(
    resources, mailbox, signing_key
):
    opened = {"database opened": 1, "outbox opened": 1}
    with TestClient(app_with(UNREACHABLE, mail=mailbox)) as client:
        assert resources == opened
        keys = [client.get("/.well-known/jwks.json").json() for _ in range(2)]
        assert keys[0] == keys[1]
        for _ in range(2):
            assert client.get("/health/ready").status_code == 503
        assert resources == opened
    assert resources == {**opened, "database closed": 1, "outbox closed": 1}


def test_a_start_that_fails_closes_what_it_has_opened(resources, signing_key):
    def wrong_settings():
        raise ValueError("wrong settings")

    app = app_with(UNREACHABLE)
    app.dependency_overrides[mail_transport] = wrong_settings
    with pytest.raises(ValueError, match="wrong settings"):
        with TestClient(app):
            pass
    assert resources == {"database opened": 1, "database closed": 1}


def test_sso_does_not_start_without_a_database_url(monkeypatch):
    monkeypatch.delenv("SSO_DATABASE_URL", raising=False)
    with pytest.raises(KeyError, match="SSO_DATABASE_URL"):
        with TestClient(create_app()):
            pass
