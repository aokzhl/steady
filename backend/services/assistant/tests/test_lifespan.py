"""What the service opens at the start: once for all, closed in its order, also when the start fails."""

import asyncio
from collections import Counter
from contextlib import asynccontextmanager
from socket import create_connection
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from focus_side import FocusSide, internal_access
from script import Gate, Script
from service import app_with, message, read_events, read_until, text_of, until
from sqlalchemy import event
from sqlalchemy.ext.asyncio import create_async_engine

from assistant import app as assembly
from assistant.app import create_app
from assistant.chats.replies import Replies
from assistant.consent import dependencies as consent
from assistant.core import auth, database
from assistant.llm import dependencies as llm
from assistant.llm.chat_model import ChatModel
from assistant.llm.embedder import ScriptedEmbedder
from assistant.note_search.dependencies import configured_access
from assistant.note_search.internal_api import InternalAccess
from assistant.note_search.vectors import Indexer
from assistant.spending.dependencies import configured_limits
from assistant.spending.service import Spending

UNREACHABLE = "postgresql+psycopg://assistant:test@127.0.0.1:1/assistant"
TENDED = ["replies", "spending", "index", "keys"]
CLOSED = ["replies", "spending", "chat model", "embedder", "database"]
WHOLE_STOP = ["internal API", *(f"tending {name}" for name in TENDED), *CLOSED]
"""In its order."""


@pytest.fixture
def opened(monkeypatch):
    """How often the database and the text of the consent are made."""
    seen = Counter()

    def counted(module, name):
        make = getattr(module, name)

        def count(*arguments):
            seen[name] += 1
            return make(*arguments)

        monkeypatch.setattr(module, name, count)

    counted(database, "open_database")
    counted(consent, "providers_from")
    return seen


@pytest.fixture
def life(monkeypatch, key_endpoint):
    """What has begun to run without a request, and what has stopped, in that order."""
    started, stopped = [], []

    def tended(owner, name):
        async def tend(_):
            started.append(name)
            try:
                await asyncio.Event().wait()
            finally:
                # Whoever stops it has to wait for it as well.
                await asyncio.sleep(0.01)
                stopped.append(f"tending {name}")

        monkeypatch.setattr(owner, "tend", tend)

    def closing(owner, method, name):
        close = getattr(owner, method)

        async def closed(self):
            await close(self)
            stopped.append(name)

        monkeypatch.setattr(owner, method, closed)

    @asynccontextmanager
    async def internal_server(*arguments):
        try:
            async with serving(*arguments):
                yield
        finally:
            stopped.append("internal API")

    def open_database(url):
        engine = opening(url)
        event.listen(
            engine.sync_engine,
            "engine_disposed",
            lambda _: stopped.append("database"),
        )
        return engine

    owners = [Replies, Spending, Indexer, auth.SigningKeys]
    for owner, name in zip(owners, TENDED, strict=True):
        tended(owner, name)
    closing(Replies, "shut_down", "replies")
    closing(Spending, "shut_down", "spending")
    closing(ScriptedEmbedder, "close", "embedder")
    billing = Mock()
    billing.close = AsyncMock(side_effect=lambda: stopped.append("chat model"))
    paid = ChatModel(Script([]).model, billing)
    monkeypatch.setattr(llm, "chat_model_from", lambda _: paid)
    serving, opening = assembly.internal_server, database.open_database
    monkeypatch.setattr(assembly, "internal_server", internal_server)
    monkeypatch.setattr(database, "open_database", open_database)
    return started, stopped


def test_the_public_and_the_internal_api_share_one_database_and_one_consent(
    opened, serve
):
    access = internal_access()
    service, focus = serve(internal=access), FocusSide(access)
    until(focus.is_open)
    account = service.account()
    assert focus.index_of(account.id) is not None
    assert account.chat().say("Привет")
    assert opened == {"open_database": 1, "providers_from": 1}


def test_what_needs_no_request_runs_from_the_start_and_stops_in_its_order(life):
    started, stopped = life
    access = internal_access()
    with TestClient(app_with(UNREACHABLE, internal=access)):
        until(lambda: len(started) == len(TENDED))
        assert sorted(started) == sorted(TENDED)
        until(lambda: is_listening(access))
        assert stopped == []
    assert stopped == WHOLE_STOP
    assert not is_listening(access)


def is_listening(access: InternalAccess) -> bool:
    try:
        create_connection((access.host, access.port)).close()
    except ConnectionRefusedError:
        return False
    return True


@pytest.mark.parametrize(
    ("setting", "closed"),
    [
        (configured_access, ["database"]),
        (configured_limits, ["chat model", "embedder", "database"]),
        (auth.configured_keys, CLOSED),
    ],
    ids=["internal API", "limits", "keys"],
)
def test_wrong_settings_stop_the_start_before_any_work_begins(life, setting, closed):
    def wrong():
        raise ValueError("wrong settings")

    app = app_with(UNREACHABLE)
    app.dependency_overrides[setting] = wrong
    with pytest.raises(ValueError, match="wrong settings"), TestClient(app):
        pass
    assert life == ([], closed)


def test_a_start_that_fails_at_its_last_step_leaves_nothing_behind(life):
    started, stopped = life
    access = internal_access()

    def fails():
        until(lambda: len(started) == len(TENDED) and is_listening(access))
        raise RuntimeError("the last step of the start")

    app = app_with(UNREACHABLE, internal=access)
    app.get("/last", dependencies=[Depends(fails, scope="lifespan")])(lambda: None)
    with pytest.raises(RuntimeError, match="the last step"), TestClient(app):
        pass
    assert stopped == WHOLE_STOP
    assert not is_listening(access)


@pytest.mark.parametrize(
    ("changed", "error", "told"),
    [
        ({"ASSISTANT_DATABASE_URL": None}, KeyError, "ASSISTANT_DATABASE_URL"),
        ({"ASSISTANT_ISSUER": None}, ValueError, "ASSISTANT_ISSUER requires HTTPS"),
        ({"ASSISTANT_JWKS_URL": "http://sso"}, ValueError, "ASSISTANT_JWKS_URL"),
        (
            {"ASSISTANT_INTERNAL_SECRET": "s", "ASSISTANT_INTERNAL_ADDRESS": "x"},
            ValueError,
            "ASSISTANT_INTERNAL_ADDRESS",
        ),
    ],
    ids=str,
)
def test_what_wrong_settings_are_told(key_endpoint, monkeypatch, changed, error, told):
    monkeypatch.setenv("ASSISTANT_DATABASE_URL", UNREACHABLE)
    for name, value in changed.items():
        if value is None:
            monkeypatch.delenv(name)
        else:
            monkeypatch.setenv(name, value)
    with pytest.raises(error, match=told), TestClient(create_app()):
        pass


def test_a_reply_holds_no_connection_while_it_streams(serve, monkeypatch):
    def single_connection(url):
        return create_async_engine(url, pool_size=1, max_overflow=0, pool_timeout=2)

    monkeypatch.setattr(database, "open_database", single_connection)
    gates = [Gate(), Gate()]
    service = serve(model=Script(*(["Первое. ", gate, "Второе."] for gate in gates)).model)  # fmt: skip
    first, second = service.chat(), service.chat()
    with first.asking(message("Расскажи")) as one, second.asking(message("И ты")) as two:  # fmt: skip
        streams = [read_events(one), read_events(two)]
        for stream in streams:
            read_until(stream, "Первое.")
        # Both are open, and there is one connection for everybody.
        for chat in (first, second):
            assert chat.read()["last_reply"]["status"] == "running"
        for gate in gates:
            gate.set()
        assert ["Второе." in text_of(list(stream)) for stream in streams] == [True] * 2
