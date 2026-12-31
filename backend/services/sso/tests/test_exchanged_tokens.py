from datetime import UTC, datetime, timedelta
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from sso.accounts.tables import Account
from sso.app import create_app
from sso.core.signing import SigningKey
from sso.sessions.service import issue_tokens

ISSUER = "https://steady.test/sso"
EXCHANGES = [
    ("/sync-tokens", "steady-sync", "JWT"),
    ("/assistant-tokens", "steady-assistant", "at+jwt"),
]


@pytest.fixture
def key_file(tmp_path, monkeypatch):
    path = tmp_path / "signing.pem"
    path.write_bytes(
        rsa.generate_private_key(65537, 2048).private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    monkeypatch.setenv("SSO_SIGNING_KEY_FILE", str(path))
    monkeypatch.setenv("SSO_ISSUER", ISSUER)
    return path


@pytest.fixture
def client(key_file):
    with TestClient(create_app("postgresql+psycopg://localhost/testing")) as client:
        yield client


def access_token(key_file, now=None, **claims):
    account = Account(id=uuid4(), email="account@example.test")
    token = issue_tokens(
        SigningKey(str(key_file)), ISSUER, account, now or datetime.now(UTC)
    ).access_token
    if claims:
        key = SigningKey(str(key_file))
        payload = jwt.decode(token, options={"verify_signature": False})
        token = jwt.encode(
            {**payload, **claims},
            key.private,
            algorithm="RS256",
            headers={"kid": key.kid, "typ": "at+jwt"},
        )
    return account, token


@pytest.mark.parametrize(("path", "audience", "token_type"), EXCHANGES)
def test_access_token_buys_a_token_for_the_same_account(
    client, key_file, path, audience, token_type
):
    account, access = access_token(key_file)
    response = client.post(path, headers={"Authorization": f"Bearer {access}"})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    jwks = client.get("/.well-known/jwks.json").json()
    claims = jwt.decode(
        body["token"],
        jwt.PyJWKSet.from_dict(jwks).keys[0].key,
        algorithms=["RS256"],
        audience=audience,
        issuer=ISSUER,
    )
    assert claims["sub"] == str(account.id)
    assert jwt.get_unverified_header(body["token"])["typ"] == token_type
    issued = jwt.decode(access, options={"verify_signature": False})
    assert claims["exp"] <= issued["exp"]
    assert 0 < body["expires_in"] <= 600


@pytest.mark.parametrize("path", [path for path, _, _ in EXCHANGES])
@pytest.mark.parametrize(
    "case",
    [
        "missing",
        "expired",
        "foreign key",
        "sync token",
        "assistant token",
        "wrong issuer",
    ],
)
def test_only_a_current_focus_access_token_buys_another_token(
    client, key_file, case, path
):
    _, current = access_token(key_file)
    headers = {"Authorization": f"Bearer {current}"}
    if case == "missing":
        headers = {}
    elif case == "expired":
        _, token = access_token(key_file, now=datetime.now(UTC) - timedelta(minutes=11))
        headers = {"Authorization": f"Bearer {token}"}
    elif case == "foreign key":
        other = rsa.generate_private_key(65537, 2048)
        payload = jwt.decode(current, options={"verify_signature": False})
        token = jwt.encode(payload, other, algorithm="RS256")
        headers = {"Authorization": f"Bearer {token}"}
    elif case in ("sync token", "assistant token"):
        exchange = f"/{case.replace(' ', '-')}s"
        token = client.post(exchange, headers=headers).json()["token"]
        headers = {"Authorization": f"Bearer {token}"}
    elif case == "wrong issuer":
        _, token = access_token(key_file, iss="https://other.test/sso")
        headers = {"Authorization": f"Bearer {token}"}
    response = client.post(path, headers=headers)
    assert response.status_code == 401
    assert "token" not in response.json()
