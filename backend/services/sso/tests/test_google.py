"""What sso asks of Google, what it believes, and when sign-in through Google is off."""

import logging
from collections.abc import Iterator
from threading import Thread
from time import sleep
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen

import pytest
import uvicorn
from conftest import ISSUER, app_with
from fastapi.testclient import TestClient
from provider_app import App, gmail, other_email, refused
from sqlalchemy import create_engine, text

from sso.providers import google as google_module
from sso.providers.google import Google, configured_google, vouches_for
from sso.providers.provider import BrowserRequest


@pytest.fixture
def client(google, database_url, mailbox, signing_key) -> Iterator[TestClient]:
    with TestClient(app_with(database_url, mail=mailbox)) as client:
        yield client


def test_google_is_asked_for_a_code_and_nothing_else():
    provider = Google("the-client", "the-secret", f"{ISSUER}/sign-in/google/callback")
    address = provider.address(BrowserRequest("the-state", "the-nonce", "v" * 43))
    base, _, query = address.partition("?")
    assert base == "https://accounts.google.com/o/oauth2/v2/auth"
    assert {name: value for name, [value] in parse_qs(query).items()} == {
        "client_id": "the-client",
        "response_type": "code",
        "scope": "openid email profile",
        "redirect_uri": f"{ISSUER}/sign-in/google/callback",
        "state": "the-state",
        "nonce": "the-nonce",
        # printf 'v%.0s' {1..43} | openssl dgst -sha256 -binary | base64 | tr '+/' '-_' | tr -d =
        "code_challenge": "7w_YNF9DSfIdPf_pRjSq646_kPr-2-o9NAl16JGghdM",
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }


@pytest.mark.parametrize(
    "fault",
    [
        "failure",
        "no-token",
        "aud",
        "azp",
        "iss",
        "nonce",
        "no-nonce",
        "expired",
        "key",
        "unsigned",
    ],
)
def test_an_answer_that_is_not_of_google_for_this_sign_in_is_refused(client, fault):
    app = App(client)
    code = app.come_back(app.ask_google(app.start(), **gmail(), fault=fault))
    assert refused(app.redeem(code)) == (409, "provider_failed")
    # The refusal ends the sign-in.
    assert refused(app.redeem(code)) == (400, "invalid_sign_in")


def test_the_person_may_refuse_at_google(client):
    for device in ("mac", "iphone", "android"):
        assert refused(App(client, device).sign_in(fault="refusal")) == (
            409,
            "cancelled",
        )


def test_a_google_that_does_not_answer_is_a_failure(client, google, monkeypatch):
    app = App(client)
    callback = app.ask_google(app.start(), **gmail())
    google.shutdown()
    google.server_close()
    assert refused(app.redeem(app.come_back(callback))) == (409, "provider_failed")


def test_a_google_that_hangs_does_not_hold_up_the_rest(client, google, monkeypatch):
    monkeypatch.setattr(google_module, "TIMEOUT", 1)
    app = App(client)
    callback = app.ask_google(app.start(), **gmail())
    google.shutdown()
    waiting = Thread(target=lambda: app.come_back(callback))
    waiting.start()
    assert client.get("/health/ready").status_code == 200
    waiting.join(5)
    assert not waiting.is_alive()
    Thread(target=google.serve_forever, daemon=True).start()


@pytest.mark.parametrize("change", ["changed", "missing", "of-another-provider"])
def test_an_unknown_state_returns_to_no_app(client, change):
    app = App(client)
    callback = app.ask_google(app.start(), **gmail())
    query = parse_qs(urlsplit(callback).query)
    wrong = {
        "changed": {**query, "state": "A" * 43},
        "missing": {"code": query["code"]},
        "of-another-provider": query,
    }[change]
    path = "apple" if change == "of-another-provider" else "google"
    answer = client.get(
        f"/sign-in/{path}/callback", params=wrong, follow_redirects=False
    )
    assert answer.status_code == (422 if path == "apple" else 400)
    assert "location" not in answer.headers and "app.steady" not in answer.text
    # The person is not harmed by it.
    assert app.redeem(app.come_back(callback)).status_code == 200


def test_the_same_answer_of_google_is_taken_once(client):
    app = App(client)
    callback = app.ask_google(app.start(), **gmail())
    code = app.come_back(callback)
    assert client.get(callback, follow_redirects=False).status_code == 400
    assert app.redeem(code).status_code == 200


def test_the_code_of_google_serves_only_its_own_sign_in(client):
    victim, attacker = App(client), App(client)
    stolen = parse_qs(urlsplit(victim.ask_google(victim.start(), **gmail())).query)[
        "code"
    ][0]
    own = attacker.ask_google(attacker.start(), **gmail())
    state = parse_qs(urlsplit(own).query)["state"][0]
    mixed = f"/sign-in/google/callback?state={state}&code={stolen}"
    assert refused(attacker.redeem(attacker.come_back(mixed))) == (
        409,
        "provider_failed",
    )


def test_the_app_returns_only_to_a_known_address(client):
    app = App(client)
    form = {"app": "web", "code_challenge": app.challenge}
    assert client.post("/sign-in/google/start", json=form).status_code == 422
    # An address in the request is not looked at.
    form |= {"app": "iphone", "redirect_uri": "https://attacker.test/"}
    address = client.post("/sign-in/google/start", json=form).json()[
        "authorization_url"
    ]
    assert "attacker" not in address
    app.come_back(app.ask_google(address, **gmail()) + "&redirect_uri=https://a.test/")


def test_the_page_of_the_mac_loads_nothing_and_leaks_nothing(client):
    app = App(client, "mac")
    page = client.get(app.ask_google(app.start(), **gmail()))
    assert page.headers["cache-control"] == "no-store"
    assert page.headers["referrer-policy"] == "no-referrer"
    assert page.headers["content-security-policy"].startswith("default-src 'none'")
    assert "Вернитесь в Steady" in page.text
    assert "http://" not in page.text and "https://" not in page.text


@pytest.mark.parametrize(
    "challenge", ["", "A" * 42, "A" * 44, "A" * 42 + "=", "A" * 42 + "\n"]
)
def test_an_app_proves_itself_with_s256(client, challenge):
    form = {"app": "iphone", "code_challenge": challenge}
    assert client.post("/sign-in/google/start", json=form).status_code == 422


@pytest.mark.parametrize("verifier", ["A" * 42, "A" * 129, "я" * 43, "A" * 42 + " "])
def test_a_wrong_form_of_the_secret_is_not_repeated_in_the_answer(client, verifier):
    answer = App(client).redeem("code", verifier)
    assert answer.status_code == 422
    assert verifier not in answer.text


@pytest.mark.parametrize(
    ("email", "claims", "vouched"),
    [
        ("a@gmail.com", {}, True),
        ("a@gmail.com", {"email_verified": False}, True),
        ("a@company.test", {"hd": "company.test", "email_verified": True}, True),
        ("a@company.test", {"hd": "company.test", "email_verified": "true"}, True),
        ("a@company.test", {"hd": "company.test", "email_verified": False}, False),
        ("a@company.test", {"hd": "company.test", "email_verified": "false"}, False),
        ("a@company.test", {"hd": "company.test"}, False),
        ("a@company.test", {"hd": "", "email_verified": True}, False),
        ("a@mail.test", {"email_verified": True}, False),
        ("a@googlemail.com", {"email_verified": True}, False),
        ("a@notgmail.com", {"email_verified": True}, False),
        ("a@gmail.com.test", {"email_verified": True}, False),
    ],
)
def test_google_answers_for_gmail_and_workspace_only(email, claims, vouched):
    # https://developers.google.com/identity/gsi/web/guides/verify-google-id-token
    assert vouches_for(email, claims) is vouched


# On and off

SETTINGS = ("SSO_GOOGLE_CLIENT_ID", "SSO_GOOGLE_CLIENT_SECRET", "SSO_GOOGLE_STAND_IN")


@pytest.mark.parametrize(
    "missing",
    [SETTINGS, ("SSO_GOOGLE_CLIENT_ID",), ("SSO_GOOGLE_CLIENT_SECRET",)],
)
def test_without_its_settings_sso_starts_and_google_answers_503(
    google, database_url, mailbox, signing_key, monkeypatch, missing
):
    for name in missing:
        monkeypatch.delenv(name)
    with TestClient(app_with(database_url, mail=mailbox)) as client:
        assert client.get("/health/ready").status_code == 200
        form = {"app": "mac", "code_challenge": App(client).challenge}
        started = client.post("/sign-in/google/start", json=form)
        assert refused(started) == (503, "provider_unavailable")
        callback = client.get("/sign-in/google/callback?state=a&code=b")
        assert refused(callback) == (503, "provider_unavailable")
        wrong_password = client.post(
            "/sessions", json={"email": "a@example.test", "password": "password"}
        )
        assert wrong_password.status_code == 401


@pytest.mark.parametrize(
    "issuer",
    [
        "https://sso-production-e34d29db.up.railway.app",
        "https://steady.example/sso",
        "https://localhost.steady.example",
        "https://steady.test.example",
        "https://127.0.0.1.example",
        "https://localhost@steady.example",
    ],
)
def test_production_refuses_the_stand_in(google, monkeypatch, caplog, issuer):
    with caplog.at_level(logging.ERROR):
        assert configured_google(issuer) is None
    assert "SSO_GOOGLE_STAND_IN" in caplog.text
    # Without it the same issuer asks the real Google.
    monkeypatch.delenv("SSO_GOOGLE_STAND_IN")
    provider = configured_google(issuer)
    assert provider is not None
    address = provider.address(BrowserRequest("s", "n", "v" * 43))
    assert address.startswith("https://accounts.google.com/")


def test_production_with_the_stand_in_answers_503(
    google, database_url, mailbox, signing_key, monkeypatch
):
    monkeypatch.setenv("SSO_ISSUER", "https://sso.steady.example")
    with TestClient(app_with(database_url, mail=mailbox)) as client:
        form = {"app": "mac", "code_challenge": App(client).challenge}
        started = client.post("/sign-in/google/start", json=form)
        assert refused(started) == (503, "provider_unavailable")


# What stays nowhere


def test_secrets_reach_neither_the_log_nor_the_database(
    client, google, database_url, caplog
):
    with caplog.at_level(logging.DEBUG):
        app = App(client)
        person = other_email()
        code = app.come_back(app.ask_google(app.start(), **person))
        pending = app.redeem(code).json()["pending"]
        app.sign_in(**gmail(), fault="key")
        app.sign_in(**gmail(), fault="failure")
    engine = create_engine(database_url)
    with engine.connect() as connection:
        rows = [
            str(row)
            for table in ("provider_sign_ins", "provider_links")
            for row in connection.execute(text(f"SELECT * FROM {table}"))
        ]
    engine.dispose()
    written = "\n".join(
        [record.getMessage() for record in caplog.records if "sso" in record.name]
        + rows
    )
    assert "did not name the person" in written
    secrets = [google.client_secret, *google.issued, code, pending, app.verifier]
    assert len(google.issued) >= 5
    for secret in secrets:
        assert secret not in written
    assert person["email"] not in caplog.text


def test_the_access_log_has_no_queries(google, database_url, mailbox, signing_key):
    lines = []

    class Lines(logging.Handler):
        def emit(self, record):
            lines.append(record.getMessage())

    server = uvicorn.Server(
        uvicorn.Config(app_with(database_url, mail=mailbox), port=0, lifespan="on")
    )
    access = logging.getLogger("uvicorn.access")
    handler = Lines()
    access.addHandler(handler)
    running = Thread(target=server.run)
    running.start()
    try:
        while not server.started:
            sleep(0.01)
        port = server.servers[0].sockets[0].getsockname()[1]
        with (
            patch.object(access, "disabled", False),
            pytest.raises(OSError, match="400"),
        ):
            urlopen(
                f"http://127.0.0.1:{port}/sign-in/google/callback?code=a-code&state=b"
            )
    finally:
        server.should_exit = True
        running.join(5)
        access.removeHandler(handler)
    [line] = [line for line in lines if "/sign-in/" in line]
    assert "GET /sign-in/google/callback HTTP" in line
