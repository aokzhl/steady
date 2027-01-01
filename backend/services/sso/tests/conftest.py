import os
import re
import subprocess
from collections.abc import Iterator
from threading import Event, Thread
from time import monotonic, sleep
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from fastapi.testclient import TestClient
from google_stand_in import GoogleStandIn
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError

from sso.app import create_app
from sso.core.settings import database_url as configured_database_url
from sso.mail.dependencies import mail_transport
from sso.mail.transports import Letter, MailFailure, MailTransport

SSO_ROOT = os.path.dirname(os.path.dirname(__file__))
POSTGRES_IMAGE = "postgres:17.12-bookworm"
ISSUER = "https://steady.test/sso"


class Mailbox:
    """A mail transport that keeps the letters instead of sending them."""

    def __init__(self):
        self.letters: list[Letter] = []
        self.failing = False
        self.open = Event()
        self.open.set()

    def send(self, letter: Letter) -> None:
        self.open.wait(10)
        if self.failing:
            raise MailFailure("The test mail service is down")
        self.letters.append(letter)

    def to(self, email: str) -> list[Letter]:
        return [letter for letter in self.letters if letter.to == email]

    def wait_for(self, email: str, count: int = 1) -> list[Letter]:
        """Letters requested by an answer that does not wait for them."""
        deadline = monotonic() + 5
        while len(self.to(email)) < count and monotonic() < deadline:
            sleep(0.005)
        letters = self.to(email)
        assert len(letters) == count
        return letters

    def code(self, email: str, count: int = 1) -> str:
        letter = self.wait_for(email, count)[-1]
        codes = re.findall(r"\b\d{6}\b", letter.text)
        assert len(codes) == 1
        return codes[0]


def app_with(database_url: str, mail: MailTransport | None = None) -> FastAPI:
    app = create_app()
    app.dependency_overrides[configured_database_url] = lambda: database_url
    if mail:
        app.dependency_overrides[mail_transport] = lambda: mail
    return app


@pytest.fixture
def mailbox() -> Mailbox:
    return Mailbox()


@pytest.fixture
def signing_key(monkeypatch) -> None:
    pem = rsa.generate_private_key(65537, 2048).private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    monkeypatch.setenv("SSO_ISSUER", ISSUER)
    monkeypatch.setenv("SSO_SIGNING_KEY", pem.decode("ascii"))


@pytest.fixture
def client(database_url, mailbox, signing_key) -> Iterator[TestClient]:
    with TestClient(app_with(database_url, mail=mailbox)) as client:
        yield client


@pytest.fixture
def google(monkeypatch) -> Iterator[GoogleStandIn]:
    with GoogleStandIn("test-client", "test-client-secret") as server:
        Thread(target=server.serve_forever, daemon=True).start()
        monkeypatch.setenv("SSO_GOOGLE_CLIENT_ID", server.client_id)
        monkeypatch.setenv("SSO_GOOGLE_CLIENT_SECRET", server.client_secret)
        monkeypatch.setenv("SSO_GOOGLE_STAND_IN", server.url)
        yield server
        server.shutdown()


@pytest.fixture
def email() -> str:
    return f"{uuid4()}@example.test"


def wait_for(url: str) -> None:
    engine = create_engine(url)
    deadline = monotonic() + 60
    try:
        while True:
            try:
                with engine.connect() as connection:
                    connection.execute(text("SELECT 1"))
                return
            except OperationalError:
                if monotonic() > deadline:
                    raise
                sleep(0.5)
    finally:
        engine.dispose()


def migrate(url: str, revision: str = "head") -> None:
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("SSO_DATABASE_URL", url)
        config = Config(os.path.join(SSO_ROOT, "alembic.ini"))
        if revision.startswith("-"):
            command.downgrade(config, revision)
        else:
            command.upgrade(config, revision)


def check_models(url: str) -> None:
    """The migrations and `sso.tables` describe the same tables."""
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("SSO_DATABASE_URL", url)
        command.check(Config(os.path.join(SSO_ROOT, "alembic.ini")))


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    """A migrated sso database: SSO_TEST_DATABASE_URL or a temporary Docker PostgreSQL."""
    configured = os.environ.get("SSO_TEST_DATABASE_URL")
    if configured:
        migrate(configured)
        yield configured
        return
    name = f"steady-sso-test-{uuid4()}"
    password = uuid4().hex
    subprocess.run(
        [
            "docker",
            "run",
            "-d",
            "--rm",
            "--name",
            name,
            "-e",
            f"POSTGRES_PASSWORD={password}",
            "-e",
            "POSTGRES_DB=sso",
            "-p",
            "127.0.0.1::5432",
            POSTGRES_IMAGE,
        ],
        check=True,
        capture_output=True,
    )
    try:
        port = (
            subprocess.run(
                ["docker", "port", name, "5432/tcp"],
                check=True,
                capture_output=True,
                text=True,
            )
            .stdout.split(":")[-1]
            .strip()
        )
        url = f"postgresql+psycopg://postgres:{password}@127.0.0.1:{port}/sso"
        # The image restarts the server once after init; wait for the final one.
        for _ in range(120):
            ready = subprocess.run(
                ["docker", "exec", name, "pg_isready", "-h", "127.0.0.1"],
                capture_output=True,
            )
            logs = subprocess.run(
                ["docker", "logs", name], capture_output=True, text=True
            )
            if (
                ready.returncode == 0
                and "PostgreSQL init process complete" in logs.stdout + logs.stderr
            ):
                break
            sleep(0.5)
        wait_for(url)
        migrate(url)
        yield url
    finally:
        subprocess.run(["docker", "rm", "-f", name], capture_output=True)
