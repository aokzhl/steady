"""The past chats of an account: listed by their first message, opened and deleted."""

import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from alembic import command
from alembic.config import Config
from conftest import ASSISTANT_ROOT
from script import Gate, Script
from service import message, read_events, read_until
from sqlalchemy import create_engine, text


def test_the_chats_of_an_account_come_with_the_last_used_first(serve):
    service = serve(model=Script(["Раз"], ["Два"], ["Три"], ["Чужой"]).model)
    account = service.account()
    assert account.chats() == []
    first, second = account.chat(), account.chat()
    first.say("  Что я не успел\nна этой неделе?  ")
    second.say("Что купить к празднику?")
    first.say("А завтра?")
    service.account().chat().say("Моя тайна")

    # Another device of the account sees the same.
    chats = service.account(account.id, consents=False).chats()
    assert [(each["id"], each["title"]) for each in chats] == [
        (first.id, "Что я не успел на этой неделе?"),
        (second.id, "Что купить к празднику?"),
    ]
    used = [datetime.fromisoformat(each["last_message_at"]) for each in chats]
    assert used == sorted(used, reverse=True)
    assert datetime.now(UTC) - used[0] < timedelta(minutes=1)


def test_a_long_message_makes_a_short_title(serve):
    account = serve(model=Script(["Ответ"]).model).account()
    account.chat().say("слово " * 3000)
    (chat,) = account.chats()
    assert chat["title"].startswith("слово слово")
    assert len(chat["title"]) <= 200


def test_a_deleted_chat_is_gone_with_its_events_and_does_not_come_back(serve):
    script = Script(["Ответ"], ["Другой"])
    account = serve(model=script.model).account()
    chat, other = account.chat(), account.chat()
    asked = message("Удали меня")
    assert chat.ask(asked).status_code == 200
    other.say("Останься")
    assert chat.request("DELETE").status_code == 204
    assert [each["title"] for each in account.chats()] == ["Останься"]
    assert chat.request("GET").status_code == 404
    assert chat.request("GET", f"/replies/{asked['id']}/events").status_code == 404
    assert chat.request("DELETE").status_code == 404
    # Another Mac still shows it, or a request of before comes late.
    for late in (asked, message("Ты здесь?")):
        response = chat.ask(late)
        assert (response.status_code, response.json()["detail"]) == (
            409,
            "chat_deleted",
        )
    assert len(script.requests) == 2


def test_deleting_a_chat_ends_the_reply_in_it(serve):
    gate = Gate()
    account = serve(model=Script(["Начало ", gate, "Конец"]).model).account()
    chat = account.chat()
    with chat.asking(message("Расскажи")) as response:
        events = read_events(response)
        read_until(events, "Начало")
        assert chat.request("DELETE").status_code == 204
        gate.set()
        assert "Конец" not in str(list(events))
    assert chat.request("GET").status_code == 404
    assert account.chats() == []


def test_nobody_lists_or_deletes_the_chats_of_another_account(serve):
    service = serve(model=Script(["Ответ"]).model)
    chat = service.account().chat()
    chat.say("Моя тайна")
    stranger = service.account()
    assert stranger.chats() == []
    unused = stranger.chat()
    hidden = stranger.chat(chat.id).request("DELETE")
    missing = unused.request("DELETE")
    assert hidden.status_code == missing.status_code == 404
    assert hidden.content == missing.content
    assert len(chat.texts()) == 2


def test_the_chats_of_the_previous_schema_get_their_titles(
    database_url, serve, monkeypatch
):
    """A database of its own: the others use the current schema."""
    server = create_engine(database_url, isolation_level="AUTOCOMMIT")
    name = f"titles_{uuid4().hex}"
    with server.connect() as db:
        db.execute(text(f"CREATE DATABASE {name}"))
    url = database_url.rsplit("/", 1)[0] + "/" + name
    monkeypatch.setenv("ASSISTANT_DATABASE_URL", url)
    migrations = Config(f"{ASSISTANT_ROOT}/alembic.ini")
    command.upgrade(migrations, "0002")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(text("CREATE EXTENSION vector"))
    said = [{"kind": "request", "parts": [{"part_kind": "user-prompt", "content": "Где\nполис?"}]}]  # fmt: skip
    answered = [{"kind": "response", "parts": [{"part_kind": "text", "content": "Там"}]}]  # fmt: skip
    with engine.begin() as db:
        db.execute(
            text("INSERT INTO chats (owner_id, id) VALUES (:owner, :id)"),
            [{"owner": uuid4(), "id": uuid4()} for _ in range(2)],
        )
        db.execute(
            text(
                "INSERT INTO replies (chat_key, id, request_digest, answer_id, status, alive_until, finished_at) "
                "VALUES (1, :id, '', :id, 'completed', now(), '2026-12-01T12:00:00Z')"
            ),
            {"id": uuid4()},
        )
        db.execute(
            text(
                "INSERT INTO messages (chat_key, reply_key, payload) VALUES (1, 1, :payload)"
            ),
            [{"payload": json.dumps(each)} for each in (said, answered)],
        )
    command.upgrade(migrations, "head")
    with engine.connect() as db:
        rows = db.execute(
            text("SELECT title, last_message_at FROM chats ORDER BY key")
        ).all()
    engine.dispose()
    server.dispose()
    # A chat without messages was nothing to open.
    assert [row.title for row in rows] == ["Где полис?"]
    assert rows[0].last_message_at == datetime(2026, 12, 1, 12, tzinfo=UTC)
