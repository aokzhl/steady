import json
from io import BytesIO
from time import time
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm

from focus import auth
from focus.app import create_app

ISSUER = "https://steady.test/sso"


@pytest.fixture
def keys():
    return [rsa.generate_private_key(65537, 2048) for _ in range(2)]


def public_key(key, kid):
    return dict(json.loads(RSAAlgorithm.to_jwk(key.public_key())), kid=kid, alg="RS256")


def headers(key, kid="first", **claims):
    payload = {
        "sub": str(uuid4()),
        "email": "account@example.test",
        "iss": ISSUER,
        "aud": "steady-focus",
        "exp": int(time()) + 600,
        "iat": int(time()),
        **claims,
    }
    access = jwt.encode(
        payload, key, algorithm="RS256", headers={"kid": kid, "typ": "at+jwt"}
    )
    return {"Authorization": f"Bearer {access}"}


class KeyEndpoint:
    def __init__(self, keys):
        self.keys = keys
        self.requests = 0
        self.available = True

    def open(self, request, timeout):
        assert request.full_url == ISSUER + "/.well-known/jwks.json"
        self.requests += 1
        if not self.available:
            raise OSError("sso offline")
        return BytesIO(json.dumps({"keys": self.keys}).encode())


@pytest.fixture
def service(monkeypatch, keys):
    endpoint = KeyEndpoint([public_key(keys[0], "first")])
    monkeypatch.setattr(auth, "build_opener", lambda *_: endpoint)
    monkeypatch.setenv("FOCUS_ISSUER", ISSUER)
    monkeypatch.setenv("FOCUS_JWKS_URL", ISSUER + "/.well-known/jwks.json")
    with TestClient(create_app("postgresql+psycopg://localhost/testing")) as client:
        yield client, endpoint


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


def test_initial_key_endpoint_outage_is_retryable(monkeypatch, keys):
    endpoint = KeyEndpoint([])
    endpoint.available = False
    monkeypatch.setattr(auth, "build_opener", lambda *_: endpoint)
    monkeypatch.setenv("FOCUS_ISSUER", ISSUER)
    monkeypatch.setenv("FOCUS_JWKS_URL", ISSUER + "/.well-known/jwks.json")
    with TestClient(create_app("postgresql+psycopg://localhost/testing")) as client:
        assert client.get("/account", headers=headers(keys[0])).status_code == 503


def test_focus_reads_the_same_account_from_a_web_cookie(service, keys):
    client, _ = service
    account_id = str(uuid4())
    access = headers(keys[0], sub=account_id)["Authorization"].removeprefix("Bearer ")
    cookie = {"Cookie": "__Host-steady_access=" + access}
    response = client.get("/account", headers=cookie)
    assert response.status_code == 200
    assert response.json()["id"] == account_id
    assert (
        client.get(
            "/account", headers={**cookie, "Authorization": "Basic invalid"}
        ).status_code
        == 401
    )
