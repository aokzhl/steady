from socket import socket

from conftest import app_with
from fastapi.testclient import TestClient


def test_readiness_returns_503_when_postgres_is_unreachable() -> None:
    with socket() as closed_endpoint:
        closed_endpoint.bind(("127.0.0.1", 0))
        port = closed_endpoint.getsockname()[1]
        database_url = f"postgresql+psycopg://focus:test@127.0.0.1:{port}/focus"

        with TestClient(app_with(database_url)) as client:
            response = client.get("/health/ready")

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
    assert response.headers["cache-control"] == "no-store"
