"""What Focus opens and begins at the start, and that it ends all of it, also when the start fails."""

from threading import Event

import pytest
from conftest import app_with
from fastapi import Depends
from fastapi.testclient import TestClient
from sqlalchemy import Engine, event
from sqlalchemy.exc import ArgumentError

from focus.app import create_app
from focus.assistant_texts.client import AssistantAway, AssistantClient
from focus.assistant_texts.sender import TextSender
from focus.core import auth, database
from focus.core.database import open_database

UNREACHABLE = "postgresql+psycopg://focus:test@127.0.0.1:1/focus"


@pytest.fixture
def asked(monkeypatch) -> Event:
    """Set when the Assistant is asked for the first time. Its answer takes a while."""
    first = Event()

    def ask(*_):
        first.set()
        Event().wait(0.3)
        raise AssistantAway

    monkeypatch.setenv("FOCUS_ASSISTANT_URL", "http://assistant.test")
    monkeypatch.setenv("FOCUS_ASSISTANT_SECRET", "secret")
    monkeypatch.setattr(AssistantClient, "ask", ask)
    return first


@pytest.fixture
def course(monkeypatch, asked, key_endpoint):
    """What was opened, begun, ended and closed, in this order."""
    seen: list[str] = []
    run, update_keys = TextSender.run, auth.update_keys

    def opened(url):
        engine = open_database(url)
        seen.append("database opened")
        return engine

    def sending(sender):
        seen.append("sending begun")
        run(sender)
        seen.append("sending ended")

    async def updating(keys):
        try:
            await update_keys(keys)
        finally:
            seen.append("updates of the keys ended")

    def disposed(_engine):
        seen.append("database closed")

    monkeypatch.setattr(database, "open_database", opened)
    monkeypatch.setattr(TextSender, "run", sending)
    monkeypatch.setattr(auth, "update_keys", updating)
    event.listen(Engine, "engine_disposed", disposed)
    yield seen
    event.remove(Engine, "engine_disposed", disposed)


WHOLE_COURSE = [
    "database opened",
    "sending begun",
    "sending ended",
    "updates of the keys ended",
    "database closed",
]


def test_texts_are_sent_without_a_request_until_the_stop_closes_the_database(
    course, asked
):
    with TestClient(app_with(UNREACHABLE)):
        assert asked.wait(3)
        # The stop comes while the Assistant has not answered yet.
    assert course == WHOLE_COURSE


def test_requests_share_one_database(course):
    with TestClient(app_with(UNREACHABLE)) as client:
        for _ in range(2):
            assert client.get("/health/ready").status_code == 503
        assert course == WHOLE_COURSE[:2]
    assert course == WHOLE_COURSE


def test_a_start_that_fails_ends_all_that_it_has_begun(course, asked):
    def fails():
        assert asked.wait(3)
        raise RuntimeError("the last step of the start")

    app = app_with(UNREACHABLE)
    app.get("/last", dependencies=[Depends(fails, scope="lifespan")])(lambda: None)
    with pytest.raises(RuntimeError, match="the last step of the start"):
        with TestClient(app):
            pass
    assert course == WHOLE_COURSE


@pytest.mark.parametrize(
    ("name", "value", "error", "message"),
    [
        ("FOCUS_DATABASE_URL", None, KeyError, "FOCUS_DATABASE_URL"),
        ("FOCUS_DATABASE_URL", "nowhere", ArgumentError, "Could not parse"),
        ("FOCUS_ISSUER", None, ValueError, "FOCUS_ISSUER requires HTTPS"),
        ("FOCUS_ISSUER", "http://sso", ValueError, "FOCUS_ISSUER requires HTTPS"),
        ("FOCUS_JWKS_URL", "http://sso", ValueError, "FOCUS_JWKS_URL requires HTTPS"),
    ],
)
def test_wrong_settings_stop_the_start_before_anything_is_sent(
    course, asked, monkeypatch, name, value, error, message
):
    monkeypatch.setenv("FOCUS_DATABASE_URL", UNREACHABLE)
    if value is None:
        monkeypatch.delenv(name)
    else:
        monkeypatch.setenv(name, value)
    with pytest.raises(error, match=message):
        with TestClient(create_app()):
            pass
    assert not asked.is_set()
    is_opened = name != "FOCUS_DATABASE_URL"
    assert course == (["database opened", "database closed"] if is_opened else [])
