"""Run against the provisioned PostgreSQL database from auth:smoke."""

import os
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient
from sso.app import create_app


def test_renewal_moves_only_the_active_device_expiration():
    start = datetime(2030, 1, 1, tzinfo=UTC)
    login = {
        "email": os.environ["STEADY_TEST_EMAIL"],
        "password": os.environ["STEADY_TEST_PASSWORD"],
    }
    with (
        TestClient(create_app()) as client,
        patch("sso.sessions.datetime", wraps=datetime) as clock,
    ):
        clock.now.return_value = start
        mac = client.post("/sessions", json=login).json()["refresh_token"]
        phone = client.post("/sessions", json=login).json()["refresh_token"]

        def refresh(token):
            return client.post("/sessions/refresh", json={"refresh_token": token})

        clock.now.return_value = start + timedelta(days=29)
        renewed = refresh(mac).json()["refresh_token"]
        clock.now.return_value = start + timedelta(days=30)
        assert refresh(phone).status_code == 401
        renewed = refresh(renewed).json()["refresh_token"]
        clock.now.return_value = start + timedelta(days=60)
        assert refresh(renewed).status_code == 401
