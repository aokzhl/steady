from conftest import app_with
from fastapi.testclient import TestClient


def test_sign_in_validation_keeps_the_password_private():
    with TestClient(
        app_with("postgresql+psycopg://localhost/testing"),
        base_url="https://testserver",
    ) as client:
        response = client.post(
            "/sessions", json={"email": "", "password": "only-for-this-test"}
        )
    assert response.status_code == 422
    assert "only-for-this-test" not in response.text


def test_native_refresh_requires_a_refresh_token():
    with TestClient(app_with("postgresql+psycopg://localhost/testing")) as client:
        result = client.post("/sessions/refresh")
    assert result.status_code == 422
