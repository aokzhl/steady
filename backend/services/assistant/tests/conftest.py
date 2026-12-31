import os
import subprocess
from collections.abc import Callable, Iterator
from time import monotonic, sleep
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from cryptography.hazmat.primitives.asymmetric import rsa
from openrouter_stub import KEY, OpenRouter
from pydantic_ai import models
from service import Service, running
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError
from tokens import ISSUER, KeyEndpoint, public_key

from assistant.core import auth
from assistant.llm import openrouter
from assistant.spending import service as spending

ASSISTANT_ROOT = os.path.dirname(os.path.dirname(__file__))
# PostgreSQL with pgvector, as in production.
POSTGRES = os.path.join(ASSISTANT_ROOT, "../../../infra/postgres")

# No test may reach a real model.
models.ALLOW_MODEL_REQUESTS = False


@pytest.fixture(scope="session")
def keys():
    return [rsa.generate_private_key(65537, 2048) for _ in range(2)]


@pytest.fixture
def key_endpoint(monkeypatch, keys):
    endpoint = KeyEndpoint([public_key(keys[0], "first")])
    monkeypatch.setattr(auth, "build_opener", lambda *_: endpoint)
    monkeypatch.setenv("ASSISTANT_ISSUER", ISSUER)
    monkeypatch.setenv("ASSISTANT_JWKS_URL", ISSUER + "/.well-known/jwks.json")
    return endpoint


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


def migrate(url: str) -> None:
    engine = create_engine(url)
    with engine.begin() as db:
        # As infra/assistant does for the service, whose own role may not.
        db.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
    engine.dispose()
    previous = os.environ.get("ASSISTANT_DATABASE_URL")
    os.environ["ASSISTANT_DATABASE_URL"] = url
    try:
        command.upgrade(Config(os.path.join(ASSISTANT_ROOT, "alembic.ini")), "head")
    finally:
        if previous is None:
            del os.environ["ASSISTANT_DATABASE_URL"]
        else:
            os.environ["ASSISTANT_DATABASE_URL"] = previous


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    """A migrated database of the Assistant: ASSISTANT_TEST_DATABASE_URL or a temporary Docker PostgreSQL."""
    configured = os.environ.get("ASSISTANT_TEST_DATABASE_URL")
    if configured:
        migrate(configured)
        yield configured
        return
    image = subprocess.run(
        ["docker", "build", "--quiet", "--target", "server", POSTGRES],
        check=True,
        stdout=subprocess.PIPE,
        text=True,
    ).stdout.strip()
    name = f"steady-assistant-test-{uuid4()}"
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
            "POSTGRES_DB=assistant",
            "-p",
            "127.0.0.1::5432",
            image,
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
        url = f"postgresql+psycopg://postgres:{password}@127.0.0.1:{port}/assistant"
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


@pytest.fixture
def serve(database_url, key_endpoint, keys) -> Iterator[Callable[..., Service]]:
    """Starts the service on a port of its own; the options go to `create_app`."""
    with running(database_url, keys[0]) as start:
        yield start


@pytest.fixture
def router(monkeypatch, database_url, key_endpoint):
    """The service with a real model named in its settings, and a stub of OpenRouter under it."""
    stub = OpenRouter()
    monkeypatch.setattr(openrouter, "create_async_httpx2_client", stub.client)
    monkeypatch.setattr(models, "ALLOW_MODEL_REQUESTS", True)
    monkeypatch.setattr(spending, "LOOK_UP_EVERY", 0.05)
    monkeypatch.setenv("ASSISTANT_CHAT_MODEL", "somebody/good-model")
    monkeypatch.setenv("ASSISTANT_OPENROUTER_API_KEY", KEY)
    monkeypatch.setenv("ASSISTANT_DATABASE_URL", database_url)
    engine = create_engine(database_url)
    with engine.begin() as db:
        # The tests share the month.
        db.execute(text("DELETE FROM model_requests"))
    engine.dispose()
    return stub
