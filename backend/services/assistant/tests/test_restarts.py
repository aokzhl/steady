import json
import os
import re
import subprocess
import sys
from contextlib import suppress
from datetime import timedelta
from pathlib import Path

import httpx2
import pytest
from script import Gate, Script
from service import Service, message, read_events, read_until, text_of, types_of

TESTS = Path(__file__).parent


@pytest.fixture
def short_lease(monkeypatch):
    monkeypatch.setattr("assistant.chats.replies.LEASE", timedelta(seconds=1))


@pytest.fixture
def killed_service(database_url, key_endpoint, keys):
    process = subprocess.Popen(
        [
            *(sys.executable, "-m", "uvicorn", "killed_service:create", "--factory"),
            *("--app-dir", str(TESTS), "--port", "0"),
        ],
        env={
            **os.environ,
            "PYTHONPATH": str(TESTS.parent / "src"),
            "ASSISTANT_DATABASE_URL": database_url,
            "TEST_KEYS": json.dumps(key_endpoint.keys),
        },
        stderr=subprocess.PIPE,
        text=True,
    )
    assert process.stderr
    address = next(
        found[1]
        for line in process.stderr
        if (found := re.search(r"running on (http://[\d.:]+)", line))
    )
    with httpx2.Client(base_url=address, timeout=15) as http:
        yield Service(http, keys[0], process.kill, database_url)
    process.kill()
    process.wait()


def test_a_reply_of_a_killed_service_ends_as_interrupted(
    killed_service, serve, short_lease
):
    chat = killed_service.chat()
    asked = message("Расскажи", "m1")
    with pytest.raises(httpx2.TransportError), chat.asking(asked) as response:
        events = read_events(response)
        seen = read_until(events, "Первое.")
        killed_service.shut_down()
        list(events)

    script = Script(["Ответ"])
    chat.http = serve(model=script.model).http
    # Whoever goes on reading learns the end instead of waiting for it for ever.
    rest = chat.events(asked["id"], after=seen[-1][0])
    assert types_of(rest) == ["error", "[DONE]"]
    assert rest[0][0] == seen[-1][0] + 1
    assert chat.read()["last_reply"] == {"id": asked["id"], "status": "interrupted"}
    assert chat.texts() == [("user", "Расскажи")]

    again = chat.ask(message("Расскажи", "m1"))
    assert text_of(list(read_events(again))) == "Ответ"
    assert chat.texts() == [("user", "Расскажи"), ("assistant", "Ответ")]


def test_a_service_that_shuts_down_ends_its_replies(serve):
    service = serve(model=Script(["Первое. ", Gate()]).model)
    chat = service.chat()
    asked = message("Расскажи")
    with suppress(httpx2.TransportError), chat.asking(asked) as response:
        read_until(read_events(response), "Первое.")
        service.shut_down()
    chat.http = serve().http
    assert chat.read()["last_reply"]["status"] == "interrupted"


def test_a_long_reply_outlives_its_lease(serve, short_lease):
    gate = Gate()
    chat = serve(model=Script(["Первое. ", gate, "Второе."]).model).chat()
    asked = message("Расскажи")
    with chat.asking(asked) as response:
        events = read_events(response)
        seen = read_until(events, "Первое.")
        assert not gate.wait(2.5)
        gate.set()
        assert text_of(seen + list(events)) == "Первое. Второе."
    assert chat.read()["last_reply"]["status"] == "completed"


def test_two_processes_share_the_replies_during_a_deployment(serve):
    """The old one still writes while the new one already answers."""
    writer = serve(model=Script(["Первое. ", Gate()]).model)
    chat = writer.chat()
    asked = message("Расскажи")
    with chat.asking(asked) as response:
        events = read_events(response)
        read_until(events, "Первое.")
        chat.http = serve().http
        assert chat.stop(asked["id"]).status_code == 204
        assert "abort" in types_of(chat.events(asked["id"]))
        assert "abort" in types_of(list(events))
    assert chat.read()["last_reply"]["status"] == "stopped"
    assert chat.texts() == [("user", "Расскажи"), ("assistant", "Первое. ")]
