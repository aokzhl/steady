"""Verify the access-token lifetime against the HTTPS sso from auth:smoke."""

import os
import ssl
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import httpx2
import jwt
from fastapi.testclient import TestClient
from focus.app import create_app


def test_focus_rejects_the_same_token_at_600_seconds_during_sso_outage():
    with httpx2.Client(
        base_url=os.environ["STEADY_SSO_ORIGIN"],
        verify=ssl.create_default_context(cafile=os.environ["STEADY_API_CA_FILE"]),
    ) as sso:
        signin = sso.post(
            "/sessions",
            json={
                "email": os.environ["STEADY_TEST_EMAIL"],
                "password": os.environ["STEADY_TEST_PASSWORD"],
            },
        )
        signin.raise_for_status()
        jwks = sso.get("/.well-known/jwks.json")
        jwks.raise_for_status()
    token = signin.json()["access_token"]
    keys = jwt.PyJWKSet.from_json(jwks.text)
    claims = jwt.decode(
        token,
        keys[jwt.get_unverified_header(token)["kid"]].key,
        algorithms=["RS256"],
        audience="steady-focus",
        issuer=os.environ["SSO_ISSUER"],
    )
    issued = datetime.fromtimestamp(claims["iat"], UTC)
    bearer = {"Authorization": f"Bearer {token}"}
    account = {
        "id": os.environ["STEADY_TEST_ACCOUNT_ID"],
        "email": os.environ["STEADY_TEST_EMAIL"],
    }

    with TestClient(create_app()) as focus:
        # Warm Focus's own JWKS cache while sso is reachable.
        assert focus.get("/account", headers=bearer).json() == account
        with (
            patch("socket.create_connection", side_effect=ConnectionRefusedError),
            patch("jwt.api_jwt.datetime", wraps=datetime) as clock,
        ):
            clock.now.return_value = issued + timedelta(seconds=599)
            with TestClient(create_app()) as cold_focus:
                unavailable = cold_focus.get("/account", headers=bearer)
                assert unavailable.status_code == 503
                assert unavailable.json() == {"detail": "Identity provider unavailable"}

            valid = focus.get("/account", headers=bearer)
            assert valid.status_code == 200
            assert valid.json() == account
            clock.now.return_value = issued + timedelta(seconds=600)
            expired = focus.get("/account", headers=bearer)
            assert expired.status_code == 401
            assert expired.json() == {"detail": "Invalid access token"}
