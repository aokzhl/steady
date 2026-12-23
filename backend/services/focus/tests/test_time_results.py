"""Results of the time tools through `POST /task-changes`."""

import json
import os
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from conftest import FOCUS_ROOT
from test_repeats import INVALID, REFUSED, answers, operation
from test_repeats import account as account
from test_repeats import focus as focus
from test_repeats import rows as rows
from tokens import headers

APPLIED = {"status": "applied", "revisions": {}}
STORED = (
    "SELECT owner_id::text, session_id::text, tool, task_id::text, occurrence_id::text, task_title,"
    " to_char(started_at AT TIME ZONE 'UTC', 'HH24:MI:SS.MS') AS started,"
    " to_char(ended_at AT TIME ZONE 'UTC', 'HH24:MI:SS.MS') AS ended, time_zone, active_seconds,"
    " full_pomodoros, end_reason, plan, segments FROM time_tool_results WHERE id = :id"
)


def at(time):
    return f"2026-12-24T{time}Z"


def segments(*parts):
    return json.dumps(
        [
            {"kind": kind, "started_at": at(start), "ended_at": at(end)}
            for kind, start, end in parts
        ]
    )


# Seven minutes of work with a pause between them.
WORK = segments(
    ("work", "09:00:00.250", "09:05:00.250"), ("work", "09:30:00.000", "09:32:00.000")
)


def result(row_id=None, **data):
    values = {
        "session_id": str(uuid4()),
        "tool": "stopwatch",
        "started_at": at("09:00:00.250"),
        "ended_at": at("09:32:10.000"),
        "time_zone": "Asia/Almaty",
        "active_seconds": 420,
        "end_reason": "stopped",
        "segments": WORK,
        **data,
    }
    return operation("time_tool_results", "put", row_id or str(uuid4()), data=values)


def new_task():
    task, occurrence = str(uuid4()), str(uuid4())
    return (
        task,
        occurrence,
        [
            operation("tasks", "put", task, data={"title": "Отчёт"}),
            operation("task_occurrences", "put", occurrence, data={"task_id": task}),
        ],
    )


def done(occurrence):
    return operation(
        "task_occurrences",
        "patch",
        occurrence,
        data={"completed": True, "completed_at": at("09:32:10.000")},
        expected={"completed": 1},
    )


def test_a_result_is_stored_once_with_the_completion_of_its_task(focus, rows, account):
    task, occurrence, creation = new_task()
    row = str(uuid4())
    of_task = {"task_id": task, "occurrence_id": occurrence, "task_title": "Отчёт"}
    ended = result(row, **of_task, end_reason="owner_completed")
    changes = [*creation, done(occurrence), ended]
    first = answers(focus, account, *changes)
    assert [each["status"] for each in first] == ["applied"] * 4
    # The answer was lost: the whole transaction comes again, and then the result in another one.
    assert answers(focus, account, *changes) == first
    again = {**ended, "id": str(uuid4())}
    assert answers(focus, account, again) == [APPLIED]
    [stored] = rows(STORED, id=row)
    assert stored == {
        "owner_id": stored["owner_id"],
        "session_id": ended["data"]["session_id"],
        "tool": "stopwatch",
        **of_task,
        "started": "09:00:00.250",
        "ended": "09:32:10.000",
        "time_zone": "Asia/Almaty",
        "active_seconds": 420,
        "full_pomodoros": 0,
        "end_reason": "owner_completed",
        "plan": None,
        "segments": WORK,
    }
    assert rows(
        "SELECT owner_id::text, completed FROM task_occurrences WHERE id = :id",
        id=occurrence,
    ) == [{"owner_id": stored["owner_id"], "completed": True}]
    # Other time under the same id is another result, which must not replace the first one.
    other = result(row, **of_task, active_seconds=300, segments=segments())
    assert answers(focus, account, {**other, "id": str(uuid4())}) == [INVALID]
    longer = {**ended, "id": str(uuid4())}
    longer["data"] = {**ended["data"], "ended_at": at("10:00:00.000")}
    assert answers(focus, account, longer) == [REFUSED]
    assert rows(STORED, id=row) == [stored]


def test_a_result_needs_no_task_and_outlives_it(focus, rows, account):
    task, occurrence, creation = new_task()
    alone, of_task = str(uuid4()), str(uuid4())
    answers(focus, account, *creation)
    assert answers(
        focus,
        account,
        result(alone),
        result(of_task, task_id=task, occurrence_id=occurrence, task_title="Отчёт"),
        operation("tasks", "delete", task),
        # The task is gone for good.
        result(task_id=task, occurrence_id=occurrence, task_title="Отчёт"),
    ) == [APPLIED, APPLIED, APPLIED, REFUSED]
    [kept] = rows(STORED, id=of_task)
    assert (kept["task_id"], kept["task_title"]) == (task, "Отчёт")
    assert rows(STORED, id=alone)[0]["task_id"] is None


def test_a_result_is_never_changed_nor_deleted(focus, rows, account):
    row = str(uuid4())
    assert answers(
        focus,
        account,
        result(row),
        operation(
            "time_tool_results", "patch", row, data={"active_seconds": 1}, expected={}
        ),
        operation("time_tool_results", "delete", row),
    ) == [APPLIED, INVALID, INVALID]
    assert rows(STORED, id=row)[0]["active_seconds"] == 420


def test_b_neither_changes_nor_detects_what_a_has(focus, rows, keys, account):
    task, occurrence, creation = new_task()
    row = str(uuid4())
    answers(focus, account, *creation, result(row))
    before = rows(STORED, id=row)
    stranger = headers(keys[0])
    own_task, own, own_creation = new_task()
    other_task, other, other_creation = new_task()
    assert answers(focus, stranger, *own_creation, *other_creation)[-1]["status"] == (
        "applied"
    )
    missing = str(uuid4())
    assert (
        answers(
            focus,
            stranger,
            result(row),
            result(task_id=task),
            result(task_id=missing),
            result(task_id=own_task, occurrence_id=occurrence),
            result(task_id=own_task, occurrence_id=missing),
            # Its own occurrence, but of another task and of none.
            result(task_id=own_task, occurrence_id=other),
            result(occurrence_id=own),
        )
        == [REFUSED] * 7
    )
    assert answers(
        focus,
        stranger,
        operation("time_tool_results", "patch", row, data={}, expected={}),
        operation("time_tool_results", "delete", row),
    ) == [INVALID, INVALID]
    assert rows(STORED, id=row) == before


@pytest.mark.parametrize(
    "data",
    [
        {"ended_at": at("08:00:00.000")},
        # The work is outside the session, overlaps, goes back or is of no kind.
        {"ended_at": at("09:31:00.000")},
        {"started_at": at("09:01:00.000")},
        {
            "segments": segments(
                ("work", "09:01:00", "09:06:00"), ("break", "09:05:00", "09:06:00")
            ),
            "active_seconds": 300,
        },
        {"segments": segments(("work", "09:07:00", "09:00:00.250"))},
        {"segments": WORK.replace("work", "rest")},
        {"segments": "Семь минут"},
        {"segments": "{}"},
        {"segments": WORK.replace("Z", "")},
        {"active_seconds": 421},
        {"active_seconds": 0},
        {"full_pomodoros": 1},
        {"tool": "pomodoro", "full_pomodoros": 3},
        {"tool": "pomodoro", "plan": "[]"},
        {"tool": "pomodoro", "plan": "[" * 100_000},
        {"plan": "{}"},
        {"time_zone": "Asia/Atlantis"},
        {"time_zone": ""},
    ],
)
def test_a_result_that_makes_no_sense_refuses_only_itself(focus, rows, account, data):
    task, occurrence, creation = new_task()
    row = str(uuid4())
    assert [
        each["status"] for each in answers(focus, account, *creation, done(occurrence))
    ] == ["applied"] * 3
    undone = {**done(occurrence), "id": str(uuid4()), "expected": {"completed": 2}}
    undone["data"] = {"completed": False}
    of_task = {"task_id": task, "occurrence_id": occurrence}
    assert answers(focus, account, result(row, **of_task, **data), undone) == [
        INVALID,
        {"status": "applied", "revisions": {"completed": 3}},
    ]
    assert rows(STORED, id=row) == []


@pytest.mark.parametrize(
    "data",
    [
        # Under a second is not counted: 420.75 seconds are 420.
        {"segments": WORK.replace("09:32:00.000", "09:32:00.750")},
        {
            "tool": "pomodoro",
            "full_pomodoros": 2,
            "plan": '{"work":5}',
            "end_reason": "finished",
        },
        {"tool": "timer"},
        {
            "segments": segments(
                ("work", "09:01:00", "09:03:00"),
                ("break", "09:03:00", "09:08:00"),
                ("work", "09:08:00", "09:09:00"),
            ),
            "tool": "pomodoro",
            "active_seconds": 180,
        },
        {"time_zone": "Etc/GMT-5"},
        {"time_zone": "UTC"},
    ],
)
def test_a_result_of_every_tool_is_accepted(focus, rows, account, data):
    row = str(uuid4())
    assert answers(focus, account, result(row, **data)) == [APPLIED]
    assert rows(STORED, id=row)[0]["tool"] == data.get("tool", "stopwatch")


def test_a_known_key_accepts_a_result_while_sso_is_away(
    focus, rows, keys, account, key_endpoint
):
    assert answers(focus, account, result()) == [APPLIED]
    key_endpoint.available = False
    assert answers(focus, account, result()) == [APPLIED]
    row = str(uuid4())
    expired = headers(keys[0], exp=1)
    response = focus.post(
        "/task-changes", headers=expired, json={"operations": [result(row)]}
    )
    assert response.status_code == 401
    assert rows(STORED, id=row) == []


def test_the_migration_goes_back_and_forth_with_the_tasks_kept(
    database_url, focus, rows, account, monkeypatch
):
    task, occurrence, creation = new_task()
    row = str(uuid4())
    answers(focus, account, *creation, done(occurrence), result(row, task_id=task))
    monkeypatch.setenv("FOCUS_DATABASE_URL", database_url)
    config = Config(os.path.join(FOCUS_ROOT, "alembic.ini"))
    command.downgrade(config, "0013")
    published = (
        "SELECT tablename FROM pg_publication_tables WHERE pubname = 'powersync'"
    )
    assert {"tablename": "time_tool_results"} not in rows(published)
    command.upgrade(config, "head")
    assert {"tablename": "time_tool_results"} in rows(published)
    assert rows(
        "SELECT completed FROM task_occurrences WHERE id = :id", id=occurrence
    ) == [{"completed": True}]
    assert rows(STORED, id=row) == []
