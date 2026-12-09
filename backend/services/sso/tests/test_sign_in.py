from fastapi.testclient import TestClient

from sso.app import create_app


def test_sign_in_validation_keeps_the_password_private():
    with TestClient(
        create_app("postgresql+psycopg://localhost/testing"),
        base_url="https://testserver",
    ) as client:
        response = client.post(
            "/sessions", json={"email": "", "password": "only-for-this-test"}
        )
    assert response.status_code == 422
    assert "only-for-this-test" not in response.text


def test_web_sign_in_requires_configured_browser_origin(monkeypatch):
    monkeypatch.setenv("SSO_WEB_ORIGIN", "https://steady.test")
    with TestClient(create_app("postgresql+psycopg://localhost/testing")) as client:
        for origin, status in (({}, 422), ({"Origin": "https://other.test"}, 403)):
            result = client.post(
                "/web/sessions", json={"email": "a", "password": "b"}, headers=origin
            )
            assert result.status_code == status
            assert "set-cookie" not in result.headers


def test_native_refresh_requires_explicit_token_even_with_a_cookie():
    with TestClient(create_app("postgresql+psycopg://localhost/testing")) as client:
        result = client.post(
            "/sessions/refresh", headers={"Cookie": "__Secure-steady_refresh=example"}
        )
    assert result.status_code == 422
