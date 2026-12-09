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
