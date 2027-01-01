import asyncio
from io import BytesIO
from json import dumps
from logging import ERROR
from threading import Event
from time import time
from uuid import uuid4

import jwt
import pytest
from conftest import app_with
from fastapi.testclient import TestClient
from tokens import ISSUER, KeyEndpoint, headers, public_key

from focus.core import auth


@pytest.fixture
def service(key_endpoint):
    with TestClient(app_with("postgresql+psycopg://localhost/testing")) as client:
        yield client, key_endpoint


def test_focus_accepts_only_valid_access_tokens(service, keys):
    client, _ = service
    account_id = str(uuid4())
    response = client.get("/account", headers=headers(keys[0], sub=account_id))
    assert response.json() == {"id": account_id, "email": "account@example.test"}
    for authorization in [
        {},
        headers(keys[1]),
        headers(keys[0], iss="https://other.test"),
        headers(keys[0], aud="other"),
        headers(keys[0], exp=int(time()) - 1),
    ]:
        assert client.get("/account", headers=authorization).status_code == 401


@pytest.mark.parametrize(
    ("audience", "token_type"), [("steady-sync", "JWT"), ("steady-assistant", "at+jwt")]
)
def test_focus_rejects_a_token_of_the_same_account_for_another_service(
    service, keys, audience, token_type
):
    client, _ = service
    account_id = str(uuid4())
    assert client.get("/account", headers=headers(keys[0], sub=account_id)).is_success
    # sso issues the tokens for PowerSync and the Assistant with the same subject and key, but
    # with audiences of their own.
    token = jwt.encode(
        {
            "sub": account_id,
            "iss": ISSUER,
            "aud": audience,
            "exp": int(time()) + 600,
            "iat": int(time()),
        },
        keys[0],
        algorithm="RS256",
        headers={"kid": "first", "typ": token_type},
    )
    response = client.get("/account", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_focus_rollover_and_cached_key_during_outage(service, keys, monkeypatch):
    client, endpoint = service
    assert client.get("/account", headers=headers(keys[0])).status_code == 200
    attempts = endpoint.requests
    clock = auth.monotonic() + 11
    monkeypatch.setattr(auth, "monotonic", lambda: clock)
    endpoint.keys.append(public_key(keys[1], "next"))
    assert client.get("/account", headers=headers(keys[1], "next")).status_code == 200
    assert endpoint.requests == attempts + 1
    endpoint.available = False
    clock += 11
    for _ in range(2):
        assert (
            client.get("/account", headers=headers(keys[0], "unknown")).status_code
            == 401
        )
    assert endpoint.requests == attempts + 2
    assert client.get("/account", headers=headers(keys[1], "next")).status_code == 200


def test_scheduled_refresh_retires_a_known_key_without_client_traffic(
    monkeypatch, keys, key_endpoint
):
    clock = 0
    refreshed = Event()
    next_key = public_key(keys[1], "next")
    monkeypatch.setattr(auth, "monotonic", lambda: clock)

    async def next_interval(seconds):
        nonlocal clock
        assert seconds == 300
        if clock == 0:
            clock += seconds
            key_endpoint.keys = [next_key]
        else:
            refreshed.set()
            await asyncio.Event().wait()

    monkeypatch.setattr("focus.core.auth.sleep", next_interval)
    app = app_with("postgresql+psycopg://localhost/testing")
    with TestClient(app) as client:
        assert refreshed.wait(timeout=3)
        assert key_endpoint.requests == 2
        retired, current = headers(keys[0]), headers(keys[1], "next")
        assert client.get("/account", headers=retired).status_code == 401
        assert client.get("/account", headers=current).status_code == 200
        assert key_endpoint.requests == 2


def test_an_unexpected_error_of_the_update_is_logged_and_the_update_goes_on(
    monkeypatch, keys, key_endpoint, caplog
):
    now = 0
    slept, ended = [], Event()
    answers = [[], [], [], [], {"keys": [public_key(keys[0], "first")]}, []]
    answering = iter(answers)
    monkeypatch.setattr(auth, "monotonic", lambda: now)
    # A list is not what sso answers with, and the parser of the keys does not expect it.
    monkeypatch.setattr(
        key_endpoint, "open", lambda *_, **__: BytesIO(dumps(next(answering)).encode())
    )

    async def sleep(seconds):
        nonlocal now
        slept.append(seconds)
        now += seconds
        if len(slept) == len(answers):
            ended.set()
            await asyncio.Event().wait()

    monkeypatch.setattr(auth, "sleep", sleep)
    with TestClient(app_with("postgresql+psycopg://localhost/testing")) as client:
        assert ended.wait(timeout=3)
        assert slept == [15, 60, 300, 300, 300, 15]
        assert client.get("/account", headers=headers(keys[0])).status_code == 200
    told = [r.getMessage() for r in caplog.records if r.levelno == ERROR]
    assert len(told) == 5
    assert all("keys of sso failed: AttributeError" in each for each in told)


def test_initial_key_endpoint_outage_is_retryable(monkeypatch, keys):
    endpoint = KeyEndpoint([])
    endpoint.available = False
    monkeypatch.setattr(auth, "build_opener", lambda *_: endpoint)
    monkeypatch.setenv("FOCUS_ISSUER", ISSUER)
    monkeypatch.setenv("FOCUS_JWKS_URL", ISSUER + "/.well-known/jwks.json")
    with TestClient(app_with("postgresql+psycopg://localhost/testing")) as client:
        assert client.get("/account", headers=headers(keys[0])).status_code == 503
