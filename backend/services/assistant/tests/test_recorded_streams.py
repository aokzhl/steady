"""The streams that the checks of the clients replay instead of asking this service.

Each one is recorded here, from the service itself, and every run compares the file with what the service
sends now, so that the stub of a client cannot drift from it. To add one, name it in `RECORDINGS` and run
`mise run assistant:record`.
"""

import json
import os
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest
from pydantic_ai import ToolDefinition
from script import Gate, Script
from service import Chat, message, read_events, read_until

from assistant.settings import Limits

FOLDER = Path(__file__).parents[4] / "contracts" / "assistant-streams"
UUID_TEXT = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
MOMENT = re.compile(r"\d{4}-\d\d-\d\dT[\d:.]+Z")


@dataclass
class Recording:
    """A reply to `asked`. A gate in `answer` is where the replay waits until the client does something."""

    asked: str
    answer: list[Any]
    stopped: bool = False
    tools: list[ToolDefinition] = field(default_factory=list)


RECORDINGS: dict[str, Callable[[], Recording]] = {
    "answer": lambda: Recording(
        "Что я не успел на этой неделе?",
        [
            "На этой неделе ",
            "остались ",
            Gate(),
            "**две задачи**:\n- Разобрать ответы анкеты\n",
            "- Отправить прототип команде\n\n1. Начните с первой\n",
            "2. Потом вторая\n\nПодробнее в [справке](https://example.com/help?week=1)",
            " ![снимок](https://example.com/pixel.png)",
        ],
    ),
    "stopped": lambda: Recording(
        "Расскажи подробно",
        ["Начну ", "с начала. ", Gate(), "Этого никто не увидит."],
        stopped=True,
    ),
    "interrupted": lambda: Recording(
        "Перенеси всё просроченное на понедельник",
        ["Нашёл просроченные ", "задачи. ", Gate(), RuntimeError("no model")],
    ),
}


def without_chance(taken: dict[str, Any], names: dict[str, str]) -> dict[str, Any]:
    """The same with a name for every id and one moment for all: they differ from run to run."""
    text = MOMENT.sub("2026-12-29T12:00:00Z", json.dumps(taken))
    names = dict(names)
    named = UUID_TEXT.sub(
        lambda found: names.setdefault(found[0], f"id-{len(names) - 1}"), text
    )
    return json.loads(named)


def recorded(chat: Chat, recording: Recording) -> dict[str, Any]:
    """The events of the reply and the chat after it."""
    asked = message(recording.asked, "message")
    gate = next((step for step in recording.answer if isinstance(step, Gate)), None)
    words = [step for step in recording.answer if isinstance(step, str)]
    with chat.asking(asked) as response:
        stream = read_events(response)
        events = []
        waits_after = None
        if gate:
            said = "".join(words[: recording.answer.index(gate)])
            events = read_until(stream, said)
            waits_after = events[-1][0]
            if recording.stopped:
                assert chat.stop(asked["id"]).status_code == 204
            else:
                gate.set()
        events += list(stream)
    taken = {
        "asked": recording.asked,
        "waits_after": waits_after,
        "events": [event for _, event in events],
        "chat": chat.read(),
    }
    return without_chance(taken, {asked["id"]: "{reply}", chat.id: "{chat}"})


@pytest.mark.parametrize("name", RECORDINGS)
def test_the_replayed_streams_are_the_ones_the_service_sends(serve, name):
    recording = RECORDINGS[name]()
    script = Script(recording.answer)
    chat = serve(model=script.model, tools=recording.tools).chat()
    compare(name, recorded(chat, recording))


def test_the_replayed_refusal_over_the_limit_is_the_one_the_service_sends(serve):
    asked = "Успею сегодня ещё что-нибудь?"
    refusal = serve(limits=Limits(daily_messages=0)).chat().ask(message(asked))
    refused = {"status": refusal.status_code, "body": refusal.json()}
    compare("daily-limit", without_chance({"asked": asked, "refused": refused}, {}))


def compare(name: str, taken: dict[str, Any]) -> None:
    file = FOLDER / f"{name}.json"
    if os.environ.get("RECORD_STREAMS"):
        FOLDER.mkdir(exist_ok=True)
        file.write_text(json.dumps(taken, ensure_ascii=False, indent=2) + "\n")
    assert file.exists(), "Record it: mise run assistant:record"
    assert json.loads(file.read_text()) == taken, (
        "The service sends another stream now. Look at the difference, then: mise run assistant:record"
    )


def test_every_recorded_stream_has_its_recording():
    recorded = {file.stem for file in FOLDER.glob("*.json")}
    assert recorded == {*RECORDINGS, "daily-limit"}
