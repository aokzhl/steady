import json
import os
import re
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from tokens import headers

from focus.app import create_app
from focus.task_changes.tables.tasks import TASK_TABLES

SERVICE_YAML = os.path.join(
    os.path.dirname(__file__), *[os.pardir] * 4, "infra", "powersync", "service.yaml"
)


# What the clients write and Focus takes; `frontend/packages/task-sync` checks the same.
with open(
    os.path.join(
        os.path.dirname(__file__),
        *[os.pardir] * 4,
        "contracts/examples/pomodoro-plans.json",
    ),
    encoding="utf-8",
) as examples:
    PLANS = json.load(examples)


@pytest.fixture
def focus(database_url, key_endpoint):
    with TestClient(create_app(database_url)) as client:
        yield client


@pytest.fixture
def rows(database_url):
    engine = create_engine(database_url)

    def read(sql: str, **params):
        with engine.connect() as connection:
            return [
                dict(row) for row in connection.execute(text(sql), params).mappings()
            ]

    yield read
    engine.dispose()


def new_task(title="Позвонить врачу", day="2026-12-10"):
    task, occurrence = str(uuid4()), str(uuid4())
    return (
        task,
        occurrence,
        [
            {
                "id": str(uuid4()),
                "table": "tasks",
                "op": "put",
                "row_id": task,
                "data": {"title": title},
            },
            {
                "id": str(uuid4()),
                "table": "task_occurrences",
                "op": "put",
                "row_id": occurrence,
                "data": {"task_id": task, "scheduled_on": day, "completed": False},
            },
        ],
    )


def send(focus, account, operations):
    return focus.post("/task-changes", headers=account, json={"operations": operations})


def outcomes(response):
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    return [outcome["status"] for outcome in response.json()["outcomes"]]


def test_a_new_task_and_its_occurrence_are_stored_for_the_token_owner(
    focus, rows, keys
):
    owner = str(uuid4())
    task, occurrence, operations = new_task()
    assert outcomes(send(focus, headers(keys[0], sub=owner), operations)) == [
        "applied",
        "applied",
    ]
    assert rows("SELECT owner_id::text, title FROM tasks WHERE id = :id", id=task) == [
        {"owner_id": owner, "title": "Позвонить врачу"}
    ]
    assert rows(
        "SELECT task_id::text, owner_id::text, scheduled_on::text, completed"
        " FROM task_occurrences WHERE id = :id",
        id=occurrence,
    ) == [
        {
            "task_id": task,
            "owner_id": owner,
            "scheduled_on": "2026-12-10",
            "completed": False,
        }
    ]


def test_a_retried_operation_returns_its_first_outcome_without_a_duplicate(
    focus, rows, keys
):
    account = headers(keys[0])
    task, _, operations = new_task()
    first = send(focus, account, operations)
    operations[0]["data"]["title"] = "Изменено при повторе"
    assert send(focus, account, operations).json() == first.json()
    assert rows("SELECT title FROM tasks WHERE id = :id", id=task) == [
        {"title": "Позвонить врачу"}
    ]
    assert rows(
        "SELECT count(*) FROM task_occurrences WHERE task_id = :id", id=task
    ) == [{"count": 1}]


def test_b_cannot_change_or_detect_the_rows_of_a(focus, rows, keys):
    a, b = str(uuid4()), str(uuid4())
    task, occurrence, operations = new_task()
    send(focus, headers(keys[0], sub=a), operations)
    as_b = headers(keys[0], sub=b)

    _, _, takeover = new_task(title="Чужое название")
    takeover[0]["row_id"] = task
    takeover[1]["row_id"] = occurrence
    takeover[1]["data"]["task_id"] = task
    assert outcomes(send(focus, as_b, takeover)) == ["rejected", "rejected"]

    # Attaching to the task of A looks exactly like attaching to a missing task.
    attach = new_task()[2][1:]
    attach[0]["data"]["task_id"] = task
    dangling = new_task()[2][1:]
    dangling[0]["data"]["task_id"] = str(uuid4())
    assert outcomes(send(focus, as_b, attach)) == ["rejected"]
    assert outcomes(send(focus, as_b, dangling)) == ["rejected"]

    assert rows("SELECT owner_id::text, title FROM tasks WHERE id = :id", id=task) == [
        {"owner_id": a, "title": "Позвонить врачу"}
    ]
    assert rows(
        "SELECT id::text, owner_id::text FROM task_occurrences WHERE task_id = :id",
        id=task,
    ) == [{"id": occurrence, "owner_id": a}]


def test_task_changes_accept_only_a_focus_bearer_token(focus, keys):
    _, _, operations = new_task()
    for account in [{}, headers(keys[0], aud="steady-sync"), headers(keys[1])]:
        assert send(focus, account, operations).status_code == 401


def test_an_invalid_transaction_changes_nothing(focus, rows, keys):
    task, _, operations = new_task(title="   ")
    response = send(focus, headers(keys[0]), operations)
    assert response.status_code == 422
    assert rows("SELECT count(*) FROM tasks WHERE id = :id", id=task) == [{"count": 0}]


def change(table, row_id, field, value, revision):
    return {
        "id": str(uuid4()),
        "table": table,
        "op": "patch",
        "row_id": row_id,
        "data": {field: value},
        "expected": {field: revision},
    }


def mark(occurrence, completed, revision):
    return change("task_occurrences", occurrence, "completed", completed, revision)


def test_marking_and_unmarking_an_occurrence_moves_its_revision(focus, rows, keys):
    account = headers(keys[0])
    _, occurrence, operations = new_task()
    send(focus, account, operations)

    marked = send(focus, account, [mark(occurrence, True, 1)])
    assert marked.json()["outcomes"][0]["status"] == "applied"
    assert marked.json()["outcomes"][0]["revisions"] == {"completed": 2}
    unmarked = send(focus, account, [mark(occurrence, False, 2)])
    assert unmarked.json()["outcomes"][0]["revisions"] == {"completed": 3}
    assert rows(
        "SELECT completed, completed_revision, version FROM task_occurrences"
        " WHERE id = :id",
        id=occurrence,
    ) == [{"completed": False, "completed_revision": 3, "version": 3}]


def test_a_retried_mark_does_not_change_the_occurrence_twice(focus, rows, keys):
    account = headers(keys[0])
    _, occurrence, operations = new_task()
    send(focus, account, operations)
    operation = mark(occurrence, True, 1)
    first = send(focus, account, [operation])
    assert send(focus, account, [operation]).json() == first.json()
    assert rows(
        "SELECT completed, completed_revision FROM task_occurrences WHERE id = :id",
        id=occurrence,
    ) == [{"completed": True, "completed_revision": 2}]


def test_a_stale_mark_is_a_conflict_with_the_confirmed_value(focus, rows, keys):
    account = headers(keys[0])
    _, occurrence, operations = new_task()
    send(focus, account, operations)
    # The phone marks the occurrence; the Mac unmarks it from the revision it saw before.
    send(focus, account, [mark(occurrence, True, 1)])
    stale = mark(occurrence, False, 1)
    response = send(focus, account, [stale])
    assert response.json()["outcomes"] == [
        {
            "id": stale["id"],
            "status": "conflict",
            "confirmed": {"completed": True},
            "revisions": {"completed": 2},
        }
    ]
    assert rows(
        "SELECT completed, completed_revision FROM task_occurrences WHERE id = :id",
        id=occurrence,
    ) == [{"completed": True, "completed_revision": 2}]
    # The retry repeats the conflict even after the occurrence has moved on.
    send(focus, account, [mark(occurrence, False, 2)])
    assert send(focus, account, [stale]).json() == response.json()


def test_independent_changes_of_different_fields_are_both_kept(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, operations = new_task()
    send(focus, account, operations)
    # The Mac renames the task and the phone marks its occurrence, each from what it saw.
    renamed = change("tasks", task, "title", "Позвонить врачу утром", 1)
    assert outcomes(send(focus, account, [renamed])) == ["applied"]
    assert outcomes(send(focus, account, [mark(occurrence, True, 1)])) == ["applied"]
    assert rows(
        "SELECT t.title, t.title_revision, o.completed, o.completed_revision"
        " FROM tasks t JOIN task_occurrences o ON o.task_id = t.id WHERE t.id = :id",
        id=task,
    ) == [
        {
            "title": "Позвонить врачу утром",
            "title_revision": 2,
            "completed": True,
            "completed_revision": 2,
        }
    ]
    # A second rename from the same stale view is a conflict of the title alone.
    again = send(focus, account, [change("tasks", task, "title", "Вечером", 1)])
    assert again.json()["outcomes"][0]["confirmed"] == {
        "title": "Позвонить врачу утром"
    }


def test_b_cannot_mark_the_occurrence_of_a(focus, rows, keys):
    _, occurrence, operations = new_task()
    send(focus, headers(keys[0]), operations)
    stranger = send(focus, headers(keys[0]), [mark(occurrence, True, 1)])
    missing = send(focus, headers(keys[0]), [mark(str(uuid4()), True, 1)])
    assert outcomes(stranger) == outcomes(missing) == ["rejected"]
    assert rows(
        "SELECT completed FROM task_occurrences WHERE id = :id", id=occurrence
    ) == [{"completed": False}]


def test_a_conflict_in_a_transaction_keeps_the_other_changes(focus, rows, keys):
    account = headers(keys[0])
    _, first, operations = new_task()
    _, second, more = new_task(title="Купить хлеб")
    send(focus, account, operations + more)
    send(focus, account, [mark(first, True, 1)])
    assert outcomes(
        send(focus, account, [mark(first, False, 1), mark(second, True, 1)])
    ) == ["conflict", "applied"]
    assert rows(
        "SELECT completed FROM task_occurrences WHERE id IN (:a, :b) ORDER BY completed",
        a=first,
        b=second,
    ) == [{"completed": True}, {"completed": True}]


def test_the_title_and_the_priority_change_by_their_own_revisions(focus, rows, keys):
    account = headers(keys[0])
    task, _, operations = new_task()
    created = send(focus, account, operations)
    assert created.json()["outcomes"][0]["revisions"] == {
        "title": 1,
        "priority": 1,
        "note": 1,
        "project": 1,
        "recurrence": 1,
        "pomodoro_plan": 1,
        "deleted": 1,
    }
    stored = "SELECT title, priority FROM tasks WHERE id = :id"
    # A task has no priority until one is chosen.
    assert rows(stored, id=task) == [{"title": "Позвонить врачу", "priority": None}]

    # The Mac renames the task and the phone sets its priority, each from what it saw.
    renamed = change("tasks", task, "title", "  Позвонить врачу утром\n", 1)
    urgent = change("tasks", task, "priority", "highest", 1)
    assert outcomes(send(focus, account, [renamed])) == ["applied"]
    first = send(focus, account, [urgent])
    assert first.json()["outcomes"][0]["revisions"] == {"priority": 3}
    assert rows(stored, id=task) == [
        {"title": "Позвонить врачу утром", "priority": "highest"}
    ]

    # The Mac chooses another priority from its stale view; the retry of the first is not one.
    stale = change("tasks", task, "priority", "low", 1)
    assert send(focus, account, [stale]).json()["outcomes"] == [
        {
            "id": stale["id"],
            "status": "conflict",
            "confirmed": {"priority": "highest"},
            "revisions": {"priority": 3},
        }
    ]
    assert send(focus, account, [urgent]).json() == first.json()

    cleared = send(focus, account, [change("tasks", task, "priority", None, 3)])
    assert outcomes(cleared) == ["applied"]
    assert rows(stored, id=task) == [
        {"title": "Позвонить врачу утром", "priority": None}
    ]


def test_the_note_changes_by_its_own_revision(focus, rows, keys):
    account = headers(keys[0])
    task, _, operations = new_task()
    operations[0]["data"]["note"] = "Взять **справку**"
    send(focus, account, operations)
    stored = "SELECT title, note, note_revision FROM tasks WHERE id = :id"
    # The Mac writes the note while the phone renames the task: both stay.
    note = "- Взять ==справку==\n- [Адрес](https://example.test)\n\n1. Позвонить\n"
    written = change("tasks", task, "note", note, 1)
    renamed = change("tasks", task, "title", "С телефона", 1)
    first = send(focus, account, [written])
    assert first.json()["outcomes"][0]["revisions"] == {"note": 2}
    assert outcomes(send(focus, account, [renamed])) == ["applied"]
    # Every character of the note stays, and a retry is not a second change.
    assert send(focus, account, [written]).json() == first.json()
    assert rows(stored, id=task) == [
        {"title": "С телефона", "note": note, "note_revision": 2}
    ]

    stale = change("tasks", task, "note", "С телефона", 1)
    assert send(focus, account, [stale]).json()["outcomes"] == [
        {
            "id": stale["id"],
            "status": "conflict",
            "confirmed": {"note": note},
            "revisions": {"note": 2},
        }
    ]
    cleared = change("tasks", task, "note", None, 2)
    assert outcomes(send(focus, account, [cleared])) == ["applied"]
    assert rows(stored, id=task) == [
        {"title": "С телефона", "note": None, "note_revision": 4}
    ]


def test_the_pomodoro_plan_changes_by_its_own_revision(focus, rows, keys):
    account = headers(keys[0])
    general, short, long = [example["text"] for example in PLANS if example["valid"]]
    task, _, operations = new_task()
    operations[0]["data"]["pomodoro_plan"] = general
    send(focus, account, operations)
    stored = "SELECT title, pomodoro_plan FROM tasks WHERE id = :id"
    assert rows(stored, id=task) == [
        {"title": "Позвонить врачу", "pomodoro_plan": general}
    ]
    # The Mac sets the plan while the phone renames the task: both stay.
    planned = change("tasks", task, "pomodoro_plan", short, 1)
    renamed = change("tasks", task, "title", "С телефона", 1)
    assert outcomes(send(focus, account, [renamed])) == ["applied"]
    first = send(focus, account, [planned])
    assert first.json()["outcomes"][0]["revisions"] == {"pomodoro_plan": 3}
    assert send(focus, account, [planned]).json() == first.json()

    stale = change("tasks", task, "pomodoro_plan", long, 1)
    assert send(focus, account, [stale]).json()["outcomes"] == [
        {
            "id": stale["id"],
            "status": "conflict",
            "confirmed": {"pomodoro_plan": short},
            "revisions": {"pomodoro_plan": 3},
        }
    ]
    # Nobody else changes it, and null is the settings of the parent or the general ones again.
    foreign = change("tasks", task, "pomodoro_plan", long, 3)
    assert outcomes(send(focus, headers(keys[0]), [foreign])) == ["rejected"]
    cleared = change("tasks", task, "pomodoro_plan", None, 3)
    assert outcomes(send(focus, account, [cleared])) == ["applied"]
    assert rows(stored, id=task) == [{"title": "С телефона", "pomodoro_plan": None}]


@pytest.mark.parametrize("example", PLANS, ids=lambda example: example["about"])
def test_a_pomodoro_plan_is_within_its_limits(focus, keys, example):
    account = headers(keys[0])
    task, _, operations = new_task()
    operations[0]["data"]["pomodoro_plan"] = example["text"]
    response = send(focus, account, operations)
    assert response.status_code == (200 if example["valid"] else 422)


def test_a_note_has_up_to_50000_characters(focus, rows, keys):
    account = headers(keys[0])
    task, _, operations = new_task()
    send(focus, account, operations)
    # Characters, not bytes or UTF-16 units.
    longest = "😀" * 50_000
    assert outcomes(
        send(focus, account, [change("tasks", task, "note", longest, 1)])
    ) == ["applied"]
    for note in (longest + "я", "Позвонить\0врачу"):
        changed = send(focus, account, [change("tasks", task, "note", note, 2)])
        assert changed.status_code == 422
    assert rows("SELECT char_length(note) FROM tasks WHERE id = :id", id=task) == [
        {"char_length": 50_000}
    ]


def test_a_task_is_created_with_a_priority(focus, rows, keys):
    task, _, operations = new_task()
    operations[0]["data"]["priority"] = "lowest"
    assert outcomes(send(focus, headers(keys[0]), operations)) == ["applied", "applied"]
    assert rows("SELECT priority FROM tasks WHERE id = :id", id=task) == [
        {"priority": "lowest"}
    ]


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("priority", "critical"),
        ("priority", ""),
        ("title", "  "),
        ("title", "Позвонить\0врачу"),
        ("title", "я" * 501),
    ],
)
def test_an_invalid_title_or_priority_is_invalid_data(focus, rows, keys, field, value):
    account = headers(keys[0])
    task, _, operations = new_task()
    send(focus, account, operations)
    response = send(focus, account, [change("tasks", task, field, value, 1)])
    assert response.status_code == 422
    assert rows("SELECT title, priority FROM tasks WHERE id = :id", id=task) == [
        {"title": "Позвонить врачу", "priority": None}
    ]


def test_b_cannot_change_the_title_the_priority_or_the_note_of_a(focus, rows, keys):
    task, _, operations = new_task()
    send(focus, headers(keys[0]), operations)
    for field, value in [("title", "Чужое"), ("priority", "high"), ("note", "Чужое")]:
        stranger = send(
            focus, headers(keys[0]), [change("tasks", task, field, value, 1)]
        )
        missing = send(
            focus, headers(keys[0]), [change("tasks", str(uuid4()), field, value, 1)]
        )
        assert outcomes(stranger) == outcomes(missing) == ["rejected"]
    assert rows("SELECT title, priority, note FROM tasks WHERE id = :id", id=task) == [
        {"title": "Позвонить врачу", "priority": None, "note": None}
    ]


def test_a_deletion_and_a_restoration_change_only_their_own_group(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, operations = new_task()
    send(focus, account, operations)
    stored = """SELECT t.title, t.deleted_at::text AS deleted_at, o.completed
        FROM tasks t JOIN task_occurrences o ON o.task_id = t.id WHERE t.id = :id"""

    # The Mac deletes the task; the phone renames and marks it before it hears of that.
    deleted = change("tasks", task, "deleted_at", "2026-12-22T09:00:00.500Z", 1)
    deleted["expected"] = {"deleted": 1}
    first = send(focus, account, [deleted])
    assert first.json()["outcomes"][0]["revisions"] == {"deleted": 2}
    renamed = change("tasks", task, "title", "С телефона", 1)
    marked = mark(occurrence, True, 1)
    assert outcomes(send(focus, account, [renamed, marked])) == ["applied", "applied"]
    assert send(focus, account, [deleted]).json() == first.json()
    # The rows stay: only the moment tells a deleted task.
    assert rows(stored, id=task) == [
        {
            "title": "С телефона",
            "deleted_at": "2026-12-22 09:00:00.5+00",
            "completed": True,
        }
    ]

    # A restoration made on what the phone saw before the deletion is a conflict.
    restored = {**deleted, "id": str(uuid4()), "data": {"deleted_at": None}}
    assert send(focus, account, [restored]).json()["outcomes"] == [
        {
            "id": restored["id"],
            "status": "conflict",
            "confirmed": {"deleted_at": "2026-12-22T09:00:00.500000Z"},
            "revisions": {"deleted": 2},
        }
    ]
    restored = {**restored, "id": str(uuid4()), "expected": {"deleted": 2}}
    assert outcomes(send(focus, account, [restored])) == ["applied"]
    assert rows(stored, id=task) == [
        {"title": "С телефона", "deleted_at": None, "completed": True}
    ]


def test_b_cannot_delete_or_restore_the_task_of_a(focus, rows, keys):
    task, _, operations = new_task()
    send(focus, headers(keys[0]), operations)
    for value in ("2026-12-22T09:00:00Z", None):
        stranger = change("tasks", task, "deleted_at", value, 1)
        stranger["expected"] = {"deleted": 1}
        missing = {**stranger, "id": str(uuid4()), "row_id": str(uuid4())}
        assert outcomes(send(focus, headers(keys[0]), [stranger, missing])) == [
            "rejected",
            "rejected",
        ]
    assert rows("SELECT deleted_at FROM tasks WHERE id = :id", id=task) == [
        {"deleted_at": None}
    ]


def schedule(occurrence, revision, **fields):
    return {
        "id": str(uuid4()),
        "table": "task_occurrences",
        "op": "patch",
        "row_id": occurrence,
        "data": fields,
        "expected": {"schedule": revision},
    }


def test_a_task_without_a_day_and_one_with_a_time_keep_their_schedule(
    focus, rows, keys
):
    account = headers(keys[0])
    created = "2026-12-01T08:30:00.000Z"
    task, inbox, operations = new_task()
    operations[0]["data"]["created_at"] = created
    operations[1]["data"] = {"task_id": task, "scheduled_on": None}
    timed = {**operations[1], "id": str(uuid4()), "row_id": str(uuid4())}
    timed["data"] = {"task_id": task, "scheduled_on": "2026-12-10", "planned_time": 540}
    response = send(focus, account, [*operations, timed])
    assert [outcome["revisions"] for outcome in response.json()["outcomes"]] == [
        {
            "title": 1,
            "priority": 1,
            "note": 1,
            "project": 1,
            "recurrence": 1,
            "pomodoro_plan": 1,
            "deleted": 1,
        },
        {"schedule": 1, "completed": 1},
        {"schedule": 1, "completed": 1},
    ]
    assert rows(
        "SELECT created_at = :at AS kept FROM tasks WHERE id = :id",
        id=task,
        at=created,
    ) == [{"kept": True}]
    assert rows(
        "SELECT scheduled_on::text, planned_time, schedule_revision"
        " FROM task_occurrences WHERE task_id = :id ORDER BY planned_time NULLS FIRST",
        id=task,
    ) == [
        {"scheduled_on": None, "planned_time": None, "schedule_revision": 1},
        {"scheduled_on": "2026-12-10", "planned_time": 540, "schedule_revision": 1},
    ]


def test_a_time_and_a_mark_from_two_devices_are_both_kept(focus, rows, keys):
    account = headers(keys[0])
    _, occurrence, operations = new_task()
    send(focus, account, operations)
    # The Mac sets the time and the phone marks the task, each from what it saw.
    timed = send(focus, account, [schedule(occurrence, 1, planned_time=540)])
    assert timed.json()["outcomes"][0]["revisions"] == {"schedule": 2}
    marked = send(focus, account, [mark(occurrence, True, 1)])
    assert marked.json()["outcomes"][0]["revisions"] == {"completed": 3}
    assert rows(
        "SELECT scheduled_on::text, planned_time, schedule_revision, completed,"
        " completed_revision FROM task_occurrences WHERE id = :id",
        id=occurrence,
    ) == [
        {
            "scheduled_on": "2026-12-10",
            "planned_time": 540,
            "schedule_revision": 2,
            "completed": True,
            "completed_revision": 3,
        }
    ]
    # Clearing the time is a change of the schedule made on its last revision.
    cleared = send(focus, account, [schedule(occurrence, 2, planned_time=None)])
    assert outcomes(cleared) == ["applied"]
    assert rows(
        "SELECT planned_time FROM task_occurrences WHERE id = :id", id=occurrence
    ) == [{"planned_time": None}]


def test_two_different_times_conflict_and_keep_the_confirmed_schedule(
    focus, rows, keys
):
    account = headers(keys[0])
    _, first, operations = new_task()
    _, second, more = new_task(title="Купить хлеб")
    send(focus, account, operations + more)
    send(focus, account, [schedule(first, 1, planned_time=540)])
    stale = schedule(first, 1, planned_time=600)
    response = send(focus, account, [stale, mark(second, True, 1)])
    assert response.json()["outcomes"][0] == {
        "id": stale["id"],
        "status": "conflict",
        "confirmed": {"scheduled_on": "2026-12-10", "planned_time": 540},
        "revisions": {"schedule": 2},
    }
    # The other task of the transaction is still marked.
    assert outcomes(response) == ["conflict", "applied"]
    assert rows(
        "SELECT planned_time FROM task_occurrences WHERE id = :id", id=first
    ) == [{"planned_time": 540}]


def test_a_new_day_and_time_leave_the_completion_and_its_moment(focus, rows, keys):
    account = headers(keys[0])
    _, occurrence, operations = new_task()
    send(focus, account, operations)
    send(focus, account, [mark(occurrence, True, 1)])
    completion = "SELECT completed, completed_at, completed_revision"
    completion += " FROM task_occurrences WHERE id = :id"
    before = rows(completion, id=occurrence)
    moved = schedule(occurrence, 1, scheduled_on="2026-12-24", planned_time=540)
    assert send(focus, account, [moved]).json()["outcomes"][0]["revisions"] == {
        "schedule": 3
    }
    # A retry of the same operation changes nothing.
    assert outcomes(send(focus, account, [moved])) == ["applied"]
    planned = "SELECT scheduled_on::text, planned_time, schedule_revision"
    planned += " FROM task_occurrences WHERE id = :id"
    assert rows(planned, id=occurrence) == [
        {"scheduled_on": "2026-12-24", "planned_time": 540, "schedule_revision": 3}
    ]
    # «Без даты» takes the time away too; a day taken away alone makes no sense.
    dayless = schedule(occurrence, 3, scheduled_on=None)
    undated = schedule(occurrence, 3, scheduled_on=None, planned_time=None)
    assert outcomes(send(focus, account, [dayless, undated])) == ["rejected", "applied"]
    assert rows(planned, id=occurrence) == [
        {"scheduled_on": None, "planned_time": None, "schedule_revision": 4}
    ]
    assert rows(completion, id=occurrence) == before


def test_two_different_days_conflict_and_keep_the_confirmed_schedule(focus, rows, keys):
    account = headers(keys[0])
    _, occurrence, operations = new_task()
    send(focus, account, operations)
    send(focus, account, [schedule(occurrence, 1, scheduled_on="2026-12-24")])
    stale = schedule(occurrence, 1, scheduled_on=None)
    assert send(focus, account, [stale]).json()["outcomes"] == [
        {
            "id": stale["id"],
            "status": "conflict",
            "confirmed": {"scheduled_on": "2026-12-24", "planned_time": None},
            "revisions": {"schedule": 2},
        }
    ]
    assert rows(
        "SELECT scheduled_on::text FROM task_occurrences WHERE id = :id", id=occurrence
    ) == [{"scheduled_on": "2026-12-24"}]


@pytest.mark.parametrize(
    "fields",
    [
        {"scheduled_on": "24.12.2026"},
        {"scheduled_on": "2026-02-31"},
        {"scheduled_on": ""},
        {"planned_time": -1},
        {"planned_time": 1440},
        {"planned_time": "09:00"},
    ],
)
def test_a_malformed_day_or_time_is_invalid_data(focus, rows, keys, fields):
    account = headers(keys[0])
    _, occurrence, operations = new_task()
    send(focus, account, operations)
    changed = send(focus, account, [schedule(occurrence, 1, **fields)])
    assert changed.status_code == 422
    assert rows(
        "SELECT scheduled_on::text, planned_time FROM task_occurrences WHERE id = :id",
        id=occurrence,
    ) == [{"scheduled_on": "2026-12-10", "planned_time": None}]


def test_b_cannot_move_the_occurrence_of_a(focus, rows, keys):
    _, occurrence, operations = new_task()
    send(focus, headers(keys[0]), operations)
    moved = schedule(occurrence, 1, scheduled_on="2026-12-24")
    refused = send(focus, headers(keys[0], sub=str(uuid4())), [moved])
    assert refused.json()["outcomes"] == [
        {"id": moved["id"], "status": "rejected", "reason": "refused"}
    ]
    assert rows(
        "SELECT scheduled_on::text FROM task_occurrences WHERE id = :id", id=occurrence
    ) == [{"scheduled_on": "2026-12-10"}]


def test_values_that_make_no_sense_refuse_only_their_operation(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, operations = new_task()
    send(focus, account, operations)
    _, other, more = new_task(title="Купить хлеб")
    # A time without a day, an unmark that keeps its moment, a change of no group.
    timeless = {**more[1], "data": {**more[1]["data"], "scheduled_on": None}}
    timeless["data"]["planned_time"] = 540
    unmarked = mark(occurrence, False, 1)
    unmarked["data"]["completed_at"] = "2026-12-10T09:00:00Z"
    unexpected = schedule(occurrence, 1, planned_time=540)
    unexpected["expected"] = {"completed": 1}
    response = send(
        focus,
        account,
        [more[0], timeless, unmarked, unexpected, mark(occurrence, True, 1)],
    )
    assert [
        (outcome["status"], outcome.get("reason"))
        for outcome in response.json()["outcomes"]
    ] == [
        ("applied", None),
        ("rejected", "invalid"),
        ("rejected", "invalid"),
        ("rejected", "invalid"),
        ("applied", None),
    ]
    assert rows("SELECT count(*) FROM task_occurrences WHERE id = :id", id=other) == [
        {"count": 0}
    ]
    # A time out of the day is invalid data of the whole transaction, as before.
    assert (
        send(focus, account, [schedule(occurrence, 1, planned_time=1440)]).status_code
        == 422
    )


def test_a_new_operation_repeating_a_creation_changes_nothing(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, operations = new_task()
    send(focus, account, operations)
    again = [{**operation, "id": str(uuid4())} for operation in operations]
    assert outcomes(send(focus, account, again)) == ["applied", "applied"]
    taken = {**operations[0], "id": str(uuid4()), "data": {"title": "Другое"}}
    response = send(focus, account, [taken])
    assert response.json()["outcomes"] == [
        {"id": taken["id"], "status": "rejected", "reason": "refused"}
    ]
    assert rows("SELECT title FROM tasks WHERE id = :id", id=task) == [
        {"title": "Позвонить врачу"}
    ]
    assert rows(
        "SELECT count(*) FROM task_occurrences WHERE task_id = :id", id=task
    ) == [{"count": 1}]


def delete(table, row):
    return {"id": str(uuid4()), "table": table, "op": "delete", "row_id": row}


def undo(task, occurrence):
    """The deletion of a task just created, as «Отменить» sends it."""
    return [delete("task_occurrences", occurrence), delete("tasks", task)]


STORED = """SELECT (SELECT count(*) FROM tasks WHERE id = :task) AS tasks,
    (SELECT count(*) FROM task_occurrences WHERE id = :occurrence) AS occurrences"""


def test_undoing_a_creation_deletes_its_rows_once(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, operations = new_task()
    kept, kept_occurrence, others = new_task("Купить хлеб")
    send(focus, account, [*operations, *others])
    undone = undo(task, occurrence)
    first = send(focus, account, undone)
    assert first.json()["outcomes"] == [
        {"id": operation["id"], "status": "applied", "revisions": {}}
        for operation in undone
    ]
    assert rows(STORED, task=task, occurrence=occurrence) == [
        {"tasks": 0, "occurrences": 0}
    ]
    # A retry after a lost answer repeats it, and so does a deletion of the missing rows.
    assert send(focus, account, undone).json() == first.json()
    assert outcomes(send(focus, account, undo(task, occurrence))) == [
        "applied",
        "applied",
    ]
    # The retried creation has its first answer too: the task does not come back.
    assert outcomes(send(focus, account, operations)) == ["applied", "applied"]
    assert rows(STORED, task=task, occurrence=occurrence) == [
        {"tasks": 0, "occurrences": 0}
    ]
    assert rows(STORED, task=kept, occurrence=kept_occurrence) == [
        {"tasks": 1, "occurrences": 1}
    ]


def test_undoing_a_creation_ignores_changes_of_another_device(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, operations = new_task()
    send(focus, account, operations)
    send(focus, account, [change("tasks", task, "title", "С телефона", 1)])
    send(focus, account, [mark(occurrence, True, 1)])
    assert outcomes(send(focus, account, undo(task, occurrence))) == [
        "applied",
        "applied",
    ]
    assert rows(STORED, task=task, occurrence=occurrence) == [
        {"tasks": 0, "occurrences": 0}
    ]
    # A change that comes after the deletion finds no row.
    late = send(focus, account, [mark(occurrence, False, 2)])
    assert outcomes(late) == ["rejected"]


def test_b_cannot_delete_the_rows_of_a(focus, rows, keys):
    task, occurrence, operations = new_task()
    send(focus, headers(keys[0]), operations)
    undone = undo(task, occurrence)
    assert send(focus, headers(keys[0]), undone).json()["outcomes"] == [
        {"id": operation["id"], "status": "rejected", "reason": "refused"}
        for operation in undone
    ]
    assert rows(STORED, task=task, occurrence=occurrence) == [
        {"tasks": 1, "occurrences": 1}
    ]


def test_the_publication_carries_the_client_columns_and_group_revisions(rows):
    published = {
        row["tablename"]: set(row["attnames"])
        for row in rows(
            "SELECT tablename, attnames FROM pg_publication_tables"
            " WHERE pubname = 'powersync'"
        )
    }
    assert published == {
        table.name: {"id", "owner_id"}
        | {column.name for column in table.columns}
        | {group.revision for group in table.groups}
        for table in TASK_TABLES
    }


def test_the_sync_stream_selects_the_published_columns(rows):
    published = {
        row["tablename"]: set(row["attnames"])
        for row in rows(
            "SELECT tablename, attnames FROM pg_publication_tables"
            " WHERE pubname = 'powersync'"
        )
    }
    with open(SERVICE_YAML, encoding="utf-8") as file:
        queries = re.findall(
            r"SELECT (.+?) FROM (\w+) WHERE owner_id = auth\.user_id\(\)(.*)",
            file.read(),
        )
    for columns, table, _ in queries:
        assert set(columns.split(", ")) == published[table]
    # A deleted task, a subtask and a series go only to the clients that say they know about them.
    assert sorted((table, where) for _, table, where in queries) == [
        ("labels", ""),
        ("profiles", " AND connection.parameter('profile') = '1'"),
        ("projects", ""),
        ("task_labels", ""),
        (
            "task_occurrences",
            " AND parent_occurrence_id IS NOT NULL AND connection.parameter('subtasks') = '1'",
        ),
        (
            "task_occurrences",
            " AND parent_occurrence_id IS NULL AND period IS NULL AND skipped = false",
        ),
        (
            "task_occurrences",
            " AND period = 'day' AND connection.parameter('series') = '1'",
        ),
        (
            "task_occurrences",
            " AND period = 'week' AND connection.parameter('weeks') = '1'",
        ),
        (
            "task_occurrences",
            " AND period IS NULL AND skipped = true AND connection.parameter('weeks') = '1'",
        ),
        (
            "tasks",
            " AND parent_id IS NOT NULL AND connection.parameter('subtasks') = '1'",
        ),
        (
            "tasks",
            " AND parent_id IS NULL AND recurrence IS NULL AND deleted_at IS NOT NULL"
            " AND connection.parameter('deleted_tasks') = '1'",
        ),
        (
            "tasks",
            " AND parent_id IS NULL AND recurrence IS NULL AND deleted_at IS NULL",
        ),
        (
            "tasks",
            " AND recurrence IS NOT NULL AND connection.parameter('series') = '1'",
        ),
        ("time_tool_results", " AND connection.parameter('time_results') = '1'"),
    ]


def test_operations_of_the_previous_shape_get_their_moments_from_focus(
    focus, rows, keys
):
    account = headers(keys[0])
    task, occurrence, operations = new_task()
    assert outcomes(send(focus, account, operations)) == ["applied", "applied"]
    assert rows(
        "SELECT now() - created_at < interval '1 min' AS recent FROM tasks"
        " WHERE id = :id",
        id=task,
    ) == [{"recent": True}]

    marked = send(focus, account, [mark(occurrence, True, 1)])
    assert marked.json()["outcomes"][0]["revisions"] == {"completed": 2}
    assert rows(
        "SELECT completed, now() - completed_at < interval '1 min' AS recent"
        " FROM task_occurrences WHERE id = :id",
        id=occurrence,
    ) == [{"completed": True, "recent": True}]
    send(focus, account, [mark(occurrence, False, 2)])
    assert rows(
        "SELECT completed, completed_at FROM task_occurrences WHERE id = :id",
        id=occurrence,
    ) == [{"completed": False, "completed_at": None}]


def test_a_conflict_of_a_mark_with_its_moment_confirms_the_moment(focus, keys):
    account = headers(keys[0])
    _, occurrence, operations = new_task()
    send(focus, account, operations)
    marked = mark(occurrence, True, 1)
    marked["data"]["completed_at"] = "2026-12-10T09:00:00.5+03:00"
    send(focus, account, [marked])
    stale = mark(occurrence, False, 1)
    stale["data"]["completed_at"] = None
    # The moment reads as PowerSync gives it to the clients: UTC with microseconds.
    assert send(focus, account, [stale]).json()["outcomes"][0]["confirmed"] == {
        "completed": True,
        "completed_at": "2026-12-10T06:00:00.500000Z",
    }
