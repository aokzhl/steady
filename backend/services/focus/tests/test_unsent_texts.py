"""What Focus hands over to the Assistant: the texts of the tasks, only of accounts with a consent there."""

import json
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Thread
from time import monotonic, sleep
from uuid import uuid4

import pytest
from conftest import app_with
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from test_subtasks import operation as an_operation
from test_subtasks import patch, put, send
from tokens import headers

from focus.assistant_texts import sender

SECRET = "the secret of both"


@dataclass
class Assistant:
    """The other side: it keeps a text unless a later one of the task has come before."""

    indexes: dict[str, int] = field(default_factory=dict)
    """By the account, for those who have consented."""
    kept: dict[tuple[int, str], dict] = field(default_factory=dict)
    sent: list[list[dict]] = field(default_factory=list)
    secrets: set[str | None] = field(default_factory=set)
    is_away: bool = False
    holds: Event | None = None
    """Set, it lets a request with texts through."""

    def texts(self, account: str) -> dict[str, str | None]:
        """The titles with the notes that it has of the account."""
        index = self.indexes.get(account)
        return {
            each["title"]: each["note"]
            for (owner, _), each in self.kept.items()
            if owner == index and each["title"] is not None
        }

    def answer(self, method: str, path: str, body: dict | None):
        if self.is_away:
            return 503, None
        if method == "GET":
            return 200, {
                "indexes": [{"id": i, "owner_id": o} for o, i in self.indexes.items()]
            }
        index = int(path.split("/")[2])
        assert body
        self.sent.append(body["texts"])
        if self.holds:
            self.holds.wait(5)
        if index not in self.indexes.values():
            return 404, None
        for each in body["texts"]:
            before = self.kept.get((index, each["task_id"]))
            if before is None or each["change"] > before["change"]:
                self.kept[index, each["task_id"]] = each
        return 204, None


@pytest.fixture
def assistant(monkeypatch):
    other = Assistant()

    class Handler(BaseHTTPRequestHandler):
        def respond(self):
            length = int(self.headers.get("content-length") or 0)
            body = json.loads(self.rfile.read(length)) if length else None
            other.secrets.add(self.headers.get("authorization"))
            status, answer = other.answer(self.command, self.path, body)
            self.send_response(status)
            data = json.dumps(answer).encode() if answer else b""
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_GET = do_POST = respond

        def log_message(self, format, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("FOCUS_ASSISTANT_URL", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setenv("FOCUS_ASSISTANT_SECRET", SECRET)
    monkeypatch.setattr(sender, "EVERY", 0.05)
    yield other
    server.shutdown()
    server.server_close()


@pytest.fixture
def focus(database_url, key_endpoint, assistant):
    with TestClient(app_with(database_url)) as client:
        yield client


@pytest.fixture
def account(keys):
    owner = str(uuid4())
    return owner, headers(keys[0], sub=owner)


def until(condition: Callable[[], bool]) -> None:
    deadline = monotonic() + 5
    while not condition():
        assert monotonic() < deadline
        sleep(0.02)


def sent_all(focus, account, *operations) -> None:
    response = send(focus, account, *operations)
    assert response.status_code == 200, response.text
    assert {each["status"] for each in response.json()["outcomes"]} == {"applied"}


def test_all_texts_go_after_the_consent_and_then_every_change(
    focus, assistant, account
):
    owner, access = account
    task, subtask = str(uuid4()), str(uuid4())
    sent_all(focus, access, put("tasks", task, title="Машина", note="Полис ОСАГО"))
    sent_all(focus, access, put("tasks", subtask, title="Продлить", parent_id=task))
    sleep(0.2)
    assert assistant.sent == []

    assistant.indexes[owner] = 1
    until(lambda: assistant.texts(owner) == {"Машина": "Полис ОСАГО", "Продлить": None})
    assert assistant.secrets == {f"Bearer {SECRET}"}
    sent_all(focus, access, patch("tasks", task, "note", 1, note="Полис до марта"))
    until(lambda: assistant.texts(owner)["Машина"] == "Полис до марта")
    sent_all(focus, access, patch("tasks", subtask, "title", 1, title="Продлить полис"))
    until(lambda: "Продлить полис" in assistant.texts(owner))
    # What is no text is not sent.
    sleep(0.2)
    before = len(assistant.sent)
    sent_all(focus, access, patch("tasks", task, "priority", 1, priority="high"))
    sleep(0.2)
    assert len(assistant.sent) == before


def test_a_deleted_task_goes_with_its_subtasks_and_comes_back_with_them(
    focus, assistant, account
):
    owner, access = account
    assistant.indexes[owner] = 1
    task, subtask = str(uuid4()), str(uuid4())
    sent_all(focus, access, put("tasks", task, title="Машина"))
    sent_all(focus, access, put("tasks", subtask, title="Продлить", parent_id=task))
    until(lambda: set(assistant.texts(owner)) == {"Машина", "Продлить"})
    moment = "2026-12-29T10:00:00Z"
    sent_all(focus, access, patch("tasks", task, "deleted", 1, deleted_at=moment))
    until(lambda: assistant.texts(owner) == {})
    # A change of a subtask meanwhile does not bring it back alone.
    sent_all(focus, access, patch("tasks", subtask, "title", 1, title="Продлить!"))
    sleep(0.2)
    assert assistant.texts(owner) == {}
    moved_on = send(focus, access, patch("tasks", task, "deleted", 1, deleted_at=None))
    revision = moved_on.json()["outcomes"][0]["revisions"]["deleted"]
    sent_all(focus, access, patch("tasks", task, "deleted", revision, deleted_at=None))
    until(lambda: set(assistant.texts(owner)) == {"Машина", "Продлить!"})
    # As undoing a creation does it, for good.
    sent_all(focus, access, an_operation("tasks", "delete", task))
    until(lambda: assistant.texts(owner) == {})


def test_a_subtask_added_while_its_task_is_being_deleted_goes_with_it(
    database_url, focus, assistant, account
):
    owner, access = account
    assistant.indexes[owner] = 1
    task = str(uuid4())
    sent_all(focus, access, put("tasks", task, title="Машина"))
    until(lambda: set(assistant.texts(owner)) == {"Машина"})
    engine = create_engine(database_url)
    with ThreadPoolExecutor() as pool, engine.begin() as adding:
        # The lock of an upload that adds a subtask: the deletion waits for it, other subtasks do not.
        locked = text("SELECT pg_backend_pid() FROM tasks WHERE id = :id FOR KEY SHARE")
        holder = adding.execute(locked, {"id": task}).scalar_one()

        def deletion_waits() -> bool:
            blocked = text(
                "SELECT count(*) FROM pg_stat_activity WHERE :pid = ANY(pg_blocking_pids(pid))"
            )
            with engine.connect() as db:
                return db.execute(blocked, {"pid": holder}).scalar_one() > 0

        deleting = pool.submit(
            sent_all, focus, access, an_operation("tasks", "delete", task)
        )
        until(deletion_waits)
        sent_all(
            focus, access, put("tasks", str(uuid4()), title="Продлить", parent_id=task)
        )
        until(lambda: set(assistant.texts(owner)) == {"Машина", "Продлить"})
        adding.commit()
        deleting.result(timeout=5)
    engine.dispose()
    until(lambda: assistant.texts(owner) == {})


def test_an_absent_assistant_holds_up_no_change_and_gets_the_last_texts_later(
    focus, assistant, account
):
    owner, access = account
    assistant.indexes[owner] = 1
    task = str(uuid4())
    sent_all(focus, access, put("tasks", task, title="Первое"))
    until(lambda: set(assistant.texts(owner)) == {"Первое"})
    assistant.is_away = True
    before = len(assistant.sent)
    began = monotonic()
    sent_all(focus, access, patch("tasks", task, "title", 1, title="Второе"))
    sent_all(focus, access, patch("tasks", task, "title", 2, title="Третье"))
    sent_all(focus, access, put("tasks", str(uuid4()), title="Другая"))
    assert monotonic() - began < 2
    assistant.is_away = False
    until(lambda: set(assistant.texts(owner)) == {"Третье", "Другая"})
    # Only the last one of a task was sent.
    titles = [each["title"] for texts in assistant.sent[before:] for each in texts]
    assert sorted(titles) == ["Другая", "Третье"]


def test_a_change_during_the_sending_is_sent_after_it(focus, assistant, account):
    owner, access = account
    assistant.indexes[owner] = 1
    assistant.holds = Event()
    task = str(uuid4())
    sent_all(focus, access, put("tasks", task, title="Раньше"))
    until(lambda: bool(assistant.sent))
    sent_all(focus, access, patch("tasks", task, "title", 1, title="Позже"))
    assistant.holds.set()
    until(lambda: set(assistant.texts(owner)) == {"Позже"})


def test_without_a_consent_nothing_is_sent_and_a_new_one_gets_everything(
    focus, assistant, account, keys
):
    owner, access = account
    other = str(uuid4())
    assistant.indexes[owner] = 1
    sent_all(focus, access, put("tasks", str(uuid4()), title="Моё"))
    sent_all(focus, headers(keys[0], sub=other), put("tasks", str(uuid4()), title="Чужое"))  # fmt: skip
    until(lambda: set(assistant.texts(owner)) == {"Моё"})
    del assistant.indexes[owner]
    sleep(0.2)
    before = len(assistant.sent)
    sent_all(focus, access, put("tasks", str(uuid4()), title="Без согласия"))
    sleep(0.2)
    assert len(assistant.sent) == before
    assistant.indexes[owner] = 2
    until(lambda: set(assistant.texts(owner)) == {"Моё", "Без согласия"})
    assert "Чужое" not in {each["title"] for texts in assistant.sent for each in texts}


def test_a_refused_operation_leaves_no_text_of_another_account(
    focus, assistant, account, keys
):
    owner, access = account
    stranger = str(uuid4())
    assistant.indexes = {owner: 1, stranger: 2}
    task = str(uuid4())
    sent_all(focus, access, put("tasks", task, title="Моё"))
    until(lambda: set(assistant.texts(owner)) == {"Моё"})
    response = send(
        focus,
        headers(keys[0], sub=stranger),
        patch("tasks", task, "title", 1, title="Взлом"),
    )
    assert response.json()["outcomes"][0]["status"] == "rejected"
    sleep(0.2)
    assert assistant.texts(stranger) == {}
    assert set(assistant.texts(owner)) == {"Моё"}


def test_without_the_address_focus_works_and_keeps_rows_only_for_known_indexes(
    database_url, key_endpoint, assistant, account, keys, monkeypatch
):
    owner, access = account
    assistant.indexes[owner] = 1
    task, new = str(uuid4()), str(uuid4())
    with TestClient(app_with(database_url)) as client:
        sent_all(client, access, put("tasks", task, title="Раньше"))
        until(lambda: set(assistant.texts(owner)) == {"Раньше"})
    before = len(assistant.sent)
    with monkeypatch.context() as without:
        without.delenv("FOCUS_ASSISTANT_URL")
        with TestClient(app_with(database_url)) as client:
            assert client.get("/health/ready").status_code == 200
            sent_all(client, access, patch("tasks", task, "title", 1, title="Позже"))
            sent_all(client, headers(keys[0], sub=new), put("tasks", str(uuid4()), title="Задача"))  # fmt: skip
            sleep(0.2)
    assert len(assistant.sent) == before
    engine = create_engine(database_url)
    with engine.connect() as db:
        kept = db.scalars(text("SELECT owner_id::text FROM unsent_texts")).all()
    engine.dispose()
    assert owner in kept and new not in kept
    # With the address back, what has changed meanwhile goes.
    with TestClient(app_with(database_url)):
        until(lambda: set(assistant.texts(owner)) == {"Позже"})


@pytest.mark.parametrize(
    ("url", "secret"),
    [
        ("http://:8001", SECRET),  # Railway knows no service of that name.
        ("assistant:8001", SECRET),
        ("http://127.0.0.1:1", SECRET),
        (None, "пароль\nX-Other: 1"),
        (None, "the secret of another"),
    ],
)
def test_wrong_settings_of_the_assistant_hold_up_nothing(
    database_url, key_endpoint, assistant, account, monkeypatch, caplog, url, secret
):
    owner, access = account
    monkeypatch.setattr(assistant, "is_away", True)
    if url:
        monkeypatch.setenv("FOCUS_ASSISTANT_URL", url)
    monkeypatch.setenv("FOCUS_ASSISTANT_SECRET", secret)
    with TestClient(app_with(database_url)) as client:
        until(lambda: "Texts are not sent" in caplog.text)
        assert client.get("/health/ready").status_code == 200
        sent_all(client, access, put("tasks", str(uuid4()), title="Задача"))
    assert secret not in caplog.text


def test_a_long_history_goes_in_several_requests(
    focus, assistant, account, monkeypatch
):
    monkeypatch.setattr(sender, "BATCH_ROWS", 3)
    monkeypatch.setattr(sender, "BATCH_CHARACTERS", 50)
    owner, access = account
    tasks = [put("tasks", str(uuid4()), title=f"Дело {n}", note="я" * 30) for n in range(5)]  # fmt: skip
    sent_all(focus, access, *tasks)
    assistant.indexes[owner] = 1
    until(lambda: len(assistant.texts(owner)) == 5)
    assert [len(texts) for texts in assistant.sent] == [1] * 5
