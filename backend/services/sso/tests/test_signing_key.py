import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from sso.app import create_app

ISSUER = "https://steady.test/sso"


def pem(key_size=2048):
    return (
        rsa.generate_private_key(65537, key_size)
        .private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
        .decode("ascii")
    )


def published_kids():
    with TestClient(create_app("postgresql+psycopg://localhost/testing")) as client:
        response = client.get("/.well-known/jwks.json")
    assert response.status_code == 200
    return [key["kid"] for key in response.json()["keys"]]


def test_key_from_the_environment_signs_without_a_key_file(monkeypatch, tmp_path):
    # Hosts such as Railway hand secrets to the process as variables, not files.
    key = pem()
    monkeypatch.setenv("SSO_ISSUER", ISSUER)
    monkeypatch.setenv("SSO_SIGNING_KEY", key)
    from_variable = published_kids()

    path = tmp_path / "signing.pem"
    path.write_text(key)
    monkeypatch.delenv("SSO_SIGNING_KEY")
    monkeypatch.setenv("SSO_SIGNING_KEY_FILE", str(path))

    assert from_variable == published_kids()


def test_key_from_the_environment_still_requires_an_https_issuer(monkeypatch):
    monkeypatch.setenv("SSO_ISSUER", "http://steady.test/sso")
    monkeypatch.setenv("SSO_SIGNING_KEY", pem())
    with pytest.raises(ValueError, match="HTTPS"):
        with TestClient(create_app("postgresql+psycopg://localhost/testing")):
            pass


def test_both_key_sources_at_once_are_rejected(monkeypatch, tmp_path):
    path = tmp_path / "signing.pem"
    path.write_text(pem())
    monkeypatch.setenv("SSO_ISSUER", ISSUER)
    monkeypatch.setenv("SSO_SIGNING_KEY_FILE", str(path))
    monkeypatch.setenv("SSO_SIGNING_KEY", pem())
    with pytest.raises(ValueError, match="SSO_SIGNING_KEY"):
        with TestClient(create_app("postgresql+psycopg://localhost/testing")):
            pass
