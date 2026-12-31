import json
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from time import sleep
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from sso.app import create_app
from sso.mail.transports import (
    MailFailure,
    ResendTransport,
    SmtpTransport,
    configured_transport,
)
from sso.registration.letters import confirmation_letter


class FakeResend(ThreadingHTTPServer):
    """Answers each request with the next prepared status and error name."""

    def __init__(self):
        self.requests = []
        self.answers = []
        super().__init__(("127.0.0.1", 0), FakeResendRequest)
        self.url = f"http://127.0.0.1:{self.server_address[1]}/emails"


class FakeResendRequest(BaseHTTPRequestHandler):
    def do_POST(self):
        assert isinstance(self.server, FakeResend)
        body = self.rfile.read(int(self.headers["Content-Length"]))
        self.server.requests.append((dict(self.headers), json.loads(body)))
        status, name, delay = self.server.answers.pop(0)
        sleep(delay)
        answer = json.dumps({"id": "1"} if status == 200 else {"name": name}).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Length", str(len(answer)))
            self.end_headers()
            self.wfile.write(answer)
        except OSError:
            pass  # The client gave up waiting.

    def log_message(self, format, *args):
        pass


@pytest.fixture
def resend() -> Iterator[FakeResend]:
    with FakeResend() as server:
        Thread(target=server.serve_forever, daemon=True).start()
        yield server
        server.shutdown()


def transport(resend):
    return ResendTransport(
        "test-key",
        "Steady <no-reply@example.test>",
        url=resend.url,
        timeout=0.3,
        pauses=(0, 0),
    )


def letter():
    return confirmation_letter(uuid4(), "person@example.test", "012345")


def test_resend_gets_the_letter_once(resend):
    resend.answers = [(200, "", 0)]
    sent = letter()
    transport(resend).send(sent)
    [(headers, body)] = resend.requests
    assert headers["Authorization"] == "Bearer test-key"
    assert headers["Idempotency-Key"] == str(sent.id)
    assert headers["User-Agent"].startswith("steady-sso")
    assert body == {
        "from": "Steady <no-reply@example.test>",
        "to": ["person@example.test"],
        "subject": sent.subject,
        "text": sent.text,
        "html": sent.html,
    }
    assert "012345" in body["text"] and "012345" in body["html"]


def test_a_request_repeated_after_a_timeout_keeps_its_key(resend):
    resend.answers = [
        (200, "", 0.6),
        (409, "concurrent_idempotent_requests", 0),
        (200, "", 0),
    ]
    transport(resend).send(letter())
    first, second, third = resend.requests
    assert first[1] == second[1] == third[1]
    keys = {headers["Idempotency-Key"] for headers, _ in resend.requests}
    assert len(keys) == 1


@pytest.mark.parametrize(
    ("answer", "requests"),
    [
        ((422, "validation_error", 0), 1),
        ((429, "daily_quota_exceeded", 0), 1),
        ((503, "service_unavailable", 0), 3),
    ],
)
def test_a_refusal_by_resend_fails_without_quoting_the_letter(resend, answer, requests):
    resend.answers = [answer] * 3
    with pytest.raises(MailFailure) as failure:
        transport(resend).send(letter())
    assert len(resend.requests) == requests
    assert "person@example.test" not in str(failure.value)


def test_an_unreachable_smtp_server_fails():
    with pytest.raises(MailFailure):
        SmtpTransport("127.0.0.1", 1, "no-reply@example.test").send(letter())


@pytest.mark.parametrize(
    "settings",
    [
        {},
        {"SSO_MAIL_TRANSPORT": ""},
        {"SSO_MAIL_TRANSPORT": "pigeon", "SSO_MAIL_FROM": "a@example.test"},
        {"SSO_MAIL_TRANSPORT": "resend"},
        {"SSO_MAIL_TRANSPORT": "resend", "SSO_MAIL_FROM": "a@example.test"},
        {"SSO_MAIL_TRANSPORT": "resend", "SSO_RESEND_API_KEY": "test-key"},
        {
            "SSO_MAIL_TRANSPORT": "smtp",
            "SSO_MAIL_FROM": "a@example.test",
            "SSO_SMTP_URL": "mailpit",
        },
    ],
)
def test_the_service_starts_with_incomplete_mail_settings(monkeypatch, settings):
    # Production gets the code before the key of Resend, and sign-in must go on.
    for name in (
        "SSO_MAIL_TRANSPORT",
        "SSO_MAIL_FROM",
        "SSO_RESEND_API_KEY",
        "SSO_SMTP_URL",
    ):
        monkeypatch.delenv(name, raising=False)
    for name, value in settings.items():
        monkeypatch.setenv(name, value)
    with TestClient(create_app("postgresql+psycopg://localhost/testing")) as client:
        response = client.post(
            "/accounts", json={"email": "a@example.test", "password": "password"}
        )
    assert response.status_code == 503


def test_complete_settings_choose_the_transport():
    sender = {"SSO_MAIL_FROM": "a@example.test"}
    assert isinstance(
        configured_transport(
            {**sender, "SSO_MAIL_TRANSPORT": "resend", "SSO_RESEND_API_KEY": "key"}
        ),
        ResendTransport,
    )
    assert isinstance(
        configured_transport(
            {
                **sender,
                "SSO_MAIL_TRANSPORT": "smtp",
                "SSO_SMTP_URL": "smtp://mailpit:1025",
            }
        ),
        SmtpTransport,
    )
