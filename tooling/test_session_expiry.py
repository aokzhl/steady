"""Run against the PostgreSQL database of the stand from auth:smoke."""

import os
import ssl
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import httpx2
from fastapi.testclient import TestClient
from sqlalchemy import text
from sso.app import create_app
from sso.core.database import open_database
from sso.core.settings import database_url


def test_renewal_moves_only_the_active_device_expiration():
    start = datetime(2030, 1, 1, tzinfo=UTC)
    login = {
        "email": os.environ["STEADY_TEST_EMAIL"],
        "password": os.environ["STEADY_TEST_PASSWORD"],
    }
    with (
        TestClient(create_app()) as client,
        patch("sso.sessions.service.datetime", wraps=datetime) as clock,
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


def wait_for_lock_waiters(connection, count):
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        waiting = connection.scalar(
            text("SELECT count(DISTINCT pid) FROM pg_locks WHERE NOT granted")
        )
        if waiting == count:
            return
        time.sleep(0.01)
    raise AssertionError(f"Expected {count} requests waiting on PostgreSQL locks")


def test_logout_racing_with_refresh_revokes_the_replacement():
    with (
        httpx2.Client(
            base_url=os.environ["STEADY_SSO_ORIGIN"],
            verify=ssl.create_default_context(cafile=os.environ["STEADY_API_CA_FILE"]),
        ) as client,
        ThreadPoolExecutor(2) as pool,
    ):
        signin = client.post(
            "/sessions",
            json={
                "email": os.environ["STEADY_TEST_EMAIL"],
                "password": os.environ["STEADY_TEST_PASSWORD"],
            },
        )
        signin.raise_for_status()
        token = {"refresh_token": signin.json()["refresh_token"]}
        # Queue both real HTTPS requests on the same row, with the exchange first.
        with open_database(database_url()).begin() as blocker:
            blocker.execute(
                text(
                    "SELECT id FROM device_sessions WHERE account_id = :id FOR UPDATE"
                ),
                {"id": os.environ["STEADY_TEST_ACCOUNT_ID"]},
            )
            refresh = pool.submit(client.post, "/sessions/refresh", json=token)
            wait_for_lock_waiters(blocker, 1)
            logout = pool.submit(client.post, "/sessions/logout", json=token)
            wait_for_lock_waiters(blocker, 2)

        assert refresh.result().status_code == 200
        assert logout.result().status_code == 204
        replacement = refresh.result().json()["refresh_token"]
        denied = client.post("/sessions/refresh", json={"refresh_token": replacement})
        assert denied.status_code == 401
