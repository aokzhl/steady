import asyncio
from threading import Event
from time import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from script import Gate, Script
from service import app_with, message, read_events, read_until
from tokens import ISSUER, KeyEndpoint, headers, public_key

from assistant.core import auth


@pytest.fixture
def chat(serve):
    return serve(model=Script(["Ответ"]).model).chat()


def test_only_a_current_token_for_the_assistant_is_accepted(serve, keys):
    owner = serve(model=Script(["Ответ"]).model).account()
    account, chat = owner.id, owner.chat()
    refused = {
        "no token": {},
        "an access token of Focus": headers(
            keys[0], sub=account, aud="steady-focus", email="account@example.test"
        ),
        "a token of PowerSync": headers(keys[0], sub=account, aud="steady-sync"),
        "a token of another type": headers(keys[0], typ="JWT", sub=account),
        "a foreign key": headers(keys[1], sub=account),
        "another issuer": headers(keys[0], sub=account, iss="https://other.test"),
        "an expired token": headers(keys[0], sub=account, exp=int(time()) - 1),
        "no account": headers(keys[0], sub="nobody"),
    }
    paths = [
        ("POST", "/replies", {"json": message("Привет")}),
        ("GET", "", {}),
        ("GET", f"/replies/{uuid4()}/events", {}),
        ("POST", f"/replies/{uuid4()}/stop", {}),
        ("DELETE", "", {}),
    ]
    of_account = [
        ("GET", "/access", {}),
        ("PUT", "/consent", {"json": {"version": "1"}}),
        ("DELETE", "/consent", {}),
        ("GET", "/chats", {}),
    ]
    for case, authorization in refused.items():
        chat.authorization = authorization
        for method, path, options in paths:
            response = chat.request(method, path, **options)
            assert response.status_code == 401, (case, method, path)
        owner.authorization = authorization
        for method, path, options in of_account:
            response = owner.request(method, path, **options)
            assert response.status_code == 401, (case, method, path)
    chat.authorization = headers(keys[0], sub=account)
    assert chat.request("GET").status_code == 404
    chat.say("Привет")


def test_another_account_sees_nothing_and_cannot_tell_that_there_is_something(serve):
    gate = Gate()
    service = serve(model=Script(["Личное ", gate], ["Ответ B"]).model)
    of_a = service.chat()
    asked = message("Моя тайна", "m1")
    with of_a.asking(asked) as response:
        events = read_events(response)
        seen = read_until(events, "Личное")

        of_b = service.chat(chat_id=of_a.id)
        unused = service.chat()
        unused.authorization = of_b.authorization
        for method, path in [
            ("GET", ""),
            ("GET", f"/replies/{asked['id']}/events"),
            ("POST", f"/replies/{asked['id']}/stop"),
        ]:
            hidden, missing = (chat.request(method, path) for chat in (of_b, unused))
            assert hidden.status_code == missing.status_code == 404
            assert hidden.content == missing.content
            assert "Личное" not in hidden.text
        # B did not stop it.
        assert of_a.read()["last_reply"]["status"] == "running"

        # The same numbers are free for B: they lead to a chat of B's own.
        reply = of_b.ask(asked)
        assert reply.status_code == 200
        assert "Личное" not in reply.text
        assert of_b.texts() == [("user", "Моя тайна"), ("assistant", "Ответ B")]
        gate.set()
        rest = list(events)
    assert of_a.events(asked["id"]) == seen + rest
    assert of_a.texts() == [("user", "Моя тайна"), ("assistant", "Личное ")]


def test_keys_roll_over_and_outlive_an_outage_of_sso(
    chat, keys, key_endpoint, monkeypatch
):
    def status(key, kid):
        chat.authorization = headers(key, kid)
        return chat.request("GET").status_code

    assert status(keys[0], "first") == 404
    clock = auth.monotonic() + 11
    monkeypatch.setattr(auth, "monotonic", lambda: clock)
    key_endpoint.keys.append(public_key(keys[1], "next"))
    assert status(keys[1], "next") == 404
    attempts = key_endpoint.requests
    key_endpoint.available = False
    clock += 11
    assert [status(keys[0], "unknown") for _ in range(2)] == [401, 401]
    assert key_endpoint.requests == attempts + 1
    assert status(keys[1], "next") == 404


def test_without_the_keys_of_sso_the_service_says_so(serve, keys, monkeypatch):
    endpoint = KeyEndpoint([])
    endpoint.available = False
    monkeypatch.setattr(auth, "build_opener", lambda *_: endpoint)
    account = serve().account(consents=False)
    assert account.chat().request("GET").status_code == 503


def test_a_retired_key_is_dropped_without_client_traffic(
    monkeypatch, keys, key_endpoint
):
    refreshed = Event()
    clock = 0

    async def next_interval(seconds):
        nonlocal clock
        assert seconds == 300
        if clock == 0:
            clock += seconds
            key_endpoint.keys = [public_key(keys[1], "next")]
        else:
            refreshed.set()
            await asyncio.Event().wait()

    monkeypatch.setattr(auth, "monotonic", lambda: clock)
    monkeypatch.setattr(auth, "sleep", next_interval)
    app = app_with("postgresql+psycopg://localhost/testing")
    signing_keys = auth.SigningKeys(ISSUER + "/.well-known/jwks.json", ISSUER)
    app.dependency_overrides[auth.configured_keys] = lambda: signing_keys
    with TestClient(app):
        assert refreshed.wait(timeout=3)
        assert signing_keys.get("first") is None
        assert signing_keys.get("next") is not None
