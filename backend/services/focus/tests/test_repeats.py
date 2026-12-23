"""Repeating tasks and the occurrences of their days through `POST /task-changes`."""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4, uuid5

import pytest
from alembic import command
from alembic.config import Config
from conftest import FOCUS_ROOT
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from tokens import headers

from focus.app import create_app

DAY = "2026-12-24"
NEXT = "2026-12-25"
REFUSED = {"status": "rejected", "reason": "refused"}
INVALID = {"status": "rejected", "reason": "invalid"}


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


def rule(*segments):
    return json.dumps(segments or ({"from": DAY, "kind": "daily"},))


def operation(table, op, row_id, **fields):
    return {"id": str(uuid4()), "table": table, "op": op, "row_id": row_id, **fields}


def series(task, recurrence=None):
    data = {"title": "Прогулка", "recurrence": recurrence or rule()}
    return operation("tasks", "put", task, data=data)


def occurrence_id(task, day=DAY):
    """The only id of the occurrence of a day, as `occurrenceId` of the package makes it."""
    return str(uuid5(UUID(task), "day/" + day))


def of_day(task, day=DAY, row_id=None, **data):
    """The first change of a day on a device: what it does not name is as computed."""
    values = {
        "task_id": task,
        "period": "day",
        "source_on": day,
        "scheduled_on": day,
        "completed": False,
        **data,
    }
    return operation(
        "task_occurrences", "put", row_id or occurrence_id(task, day), data=values
    )


def done(task, day=DAY, at="09:00", **data):
    return of_day(
        task, day, completed=True, completed_at=f"2026-12-24T{at}:00.000Z", **data
    )


def patch(table, row_id, group, revision, **data):
    return operation(table, "patch", row_id, data=data, expected={group: revision})


def answers(focus, account, *operations):
    response = focus.post(
        "/task-changes", headers=account, json={"operations": list(operations)}
    )
    assert response.status_code == 200, response.text
    return [
        {key: value for key, value in outcome.items() if key != "id"}
        for outcome in response.json()["outcomes"]
    ]


def applied(schedule, completed):
    return {
        "status": "applied",
        "revisions": {"schedule": schedule, "completed": completed},
    }


STORED = (
    "SELECT id::text, source_on::text, scheduled_on::text, completed, time_zone,"
    " to_char(completed_at AT TIME ZONE 'UTC', 'HH24:MI') AS at"
    " FROM task_occurrences WHERE task_id = :task ORDER BY source_on"
)


@pytest.fixture
def account(keys):
    return headers(keys[0])


@pytest.fixture
def task(focus, account):
    task = str(uuid4())
    answers(focus, account, series(task))
    return task


def test_a_mark_of_one_day_from_two_devices_makes_one_row(focus, rows, account, task):
    # The moments and the zones differ: it is the same mark.
    first = done(task, at="09:00", time_zone="Asia/Almaty")
    assert answers(focus, account, first) == [applied(1, 2)]
    second = done(task, at="10:00", time_zone="Europe/Berlin")
    assert answers(focus, account, second) == [applied(1, 2)]
    assert answers(focus, account, first) == [applied(1, 2)]
    # Another day is another row.
    assert answers(focus, account, done(task, NEXT)) == [applied(1, 2)]
    assert rows(STORED, task=task) == [
        {
            "id": occurrence_id(task, day),
            "source_on": day,
            "scheduled_on": day,
            "completed": True,
            "at": "09:00",
            "time_zone": zone,
        }
        for day, zone in ((DAY, "Asia/Almaty"), (NEXT, None))
    ]


def test_an_opposite_mark_conflicts_with_the_confirmed_one(focus, rows, account, task):
    row = occurrence_id(task)
    answers(
        focus,
        account,
        done(task),
        patch("task_occurrences", row, "completed", 2, completed=False),
    )
    # The other device saw neither the mark nor its removal.
    assert answers(focus, account, done(task, at="10:00")) == [
        {
            "status": "conflict",
            "confirmed": {"completed": False, "completed_at": None},
            "revisions": {"completed": 3},
        }
    ]
    assert [stored["completed"] for stored in rows(STORED, task=task)] == [False]


def test_a_mark_and_a_move_of_one_day_join_in_either_order(focus, rows, account, task):
    # What a device left as computed is not its choice: neither takes back the other one.
    assert answers(focus, account, of_day(task, scheduled_on=NEXT)) == [applied(2, 1)]
    assert answers(focus, account, done(task)) == [applied(2, 3)]
    assert answers(focus, account, done(task, NEXT)) == [applied(1, 2)]
    assert answers(focus, account, of_day(task, NEXT, scheduled_on="2026-12-28")) == [
        applied(3, 2)
    ]
    assert [
        (stored["source_on"], stored["scheduled_on"], stored["completed"])
        for stored in rows(STORED, task=task)
    ] == [(DAY, NEXT, True), (NEXT, "2026-12-28", True)]


def test_two_moves_of_one_day_conflict_whichever_comes_first(focus, account, task):
    answers(focus, account, of_day(task, scheduled_on=NEXT))
    assert answers(focus, account, of_day(task, scheduled_on=NEXT)) == [applied(2, 1)]
    assert answers(focus, account, of_day(task, scheduled_on="2026-12-28")) == [
        {
            "status": "conflict",
            "confirmed": {"scheduled_on": NEXT, "planned_time": None},
            "revisions": {"schedule": 2},
        }
    ]
    # Moved back it is the computed day again, but not the first one: that was a decision too.
    row = occurrence_id(task)
    answers(
        focus, account, patch("task_occurrences", row, "schedule", 2, scheduled_on=DAY)
    )
    [conflict] = answers(focus, account, of_day(task, scheduled_on="2026-12-28"))
    assert conflict["status"] == "conflict"


def test_two_devices_at_one_moment_make_one_row(focus, rows, account, task):
    with ThreadPoolExecutor() as pool:
        both = [
            pool.submit(answers, focus, account, change)
            for change in (done(task), of_day(task, scheduled_on=NEXT))
        ]
        assert {answer["status"] for one in both for answer in one.result()} == {
            "applied"
        }
    [stored] = rows(STORED, task=task)
    assert (stored["scheduled_on"], stored["completed"]) == (NEXT, True)


def test_the_values_of_an_occurrence_of_a_series_make_sense_together(
    focus, rows, account, task
):
    child = str(uuid4())
    row = occurrence_id(task)
    assert answers(
        focus,
        account,
        operation("tasks", "put", child, data={"title": "Шаг", "parent_id": task}),
    ) == [
        {"status": "applied", "revisions": dict.fromkeys(GROUPS, 1)},
    ]
    assert (
        answers(
            focus,
            account,
            of_day(task, row_id=str(uuid4())),
            of_day(task, row_id=occurrence_id(task, NEXT)),
            of_day(task, planned_time=540),
            of_day(task, skipped=True),
            of_day(task, source_on=None),
            of_day(task, period=None),
            of_day(child),
            of_day(task, completed_at="2026-12-24T09:00:00.000Z"),
        )
        == [INVALID] * 8
    )
    answers(focus, account, done(task))
    assert answers(
        focus,
        account,
        patch("task_occurrences", row, "schedule", 1, planned_time=540),
        patch("task_occurrences", row, "completed", 2, completed=False, skipped=True),
    ) == [INVALID, INVALID]
    assert len(rows(STORED, task=task)) == 1


GROUPS = (
    "title",
    "priority",
    "note",
    "project",
    "recurrence",
    "pomodoro_plan",
    "deleted",
)


def test_b_neither_changes_nor_detects_the_series_of_a(
    focus, rows, keys, account, task
):
    answers(focus, account, done(task))
    b = headers(keys[0])
    missing = str(uuid4())
    assert (
        answers(focus, b, done(task), done(task, NEXT), done(missing)) == [REFUSED] * 3
    )
    # Nor does it move one, whether A has a row of the day or not.
    row = occurrence_id(task)
    assert (
        answers(
            focus,
            b,
            of_day(task, scheduled_on=NEXT),
            of_day(task, NEXT, scheduled_on=DAY),
            of_day(missing, scheduled_on=NEXT),
            patch("task_occurrences", row, "schedule", 1, scheduled_on=NEXT),
        )
        == [REFUSED] * 4
    )
    [stored] = rows(STORED, task=task)
    assert (stored["source_on"], stored["scheduled_on"]) == (DAY, DAY)


def test_a_day_the_rule_does_not_give_is_accepted(focus, account, task):
    # It was marked offline under an earlier rule.
    assert answers(
        focus,
        account,
        patch(
            "tasks",
            task,
            "recurrence",
            1,
            recurrence=rule({"from": DAY, "kind": "weekdays"}),
        ),
        done(task, "2026-12-27"),
    ) == [
        {"status": "applied", "revisions": {"recurrence": 2}},
        applied(1, 2),
    ]


@pytest.mark.parametrize(
    "recurrence",
    [
        "",
        "[]",
        "{}",
        rule({"from": DAY}),
        rule({"from": DAY, "kind": "monthly"}),
        rule({"from": DAY, "kind": "days"}),
        rule({"from": DAY, "kind": "days", "days": []}),
        rule({"from": DAY, "kind": "days", "days": [0]}),
        rule({"from": DAY, "kind": "days", "days": [4, 1]}),
        rule({"from": DAY, "kind": "days", "days": [1, 1]}),
        rule({"from": DAY, "kind": "daily", "days": [1]}),
        rule({"from": DAY, "kind": "daily", "time": 1440}),
        rule({"from": DAY, "kind": "daily", "time": None}),
        rule({"from": DAY, "kind": "daily", "step": 2}),
        rule({"from": DAY, "kind": "weekly", "days": [1]}),
        rule({"from": DAY, "kind": "weekly", "last": "week"}),
        rule({"from": DAY, "kind": "none", "last": "month"}),
        rule({"from": DAY, "kind": "none", "time": 540}),
        rule(
            {"from": DAY, "kind": "none", "last": "day"},
            {"from": NEXT, "kind": "daily"},
        ),
        rule({"from": "2026-02-29", "kind": "daily"}),
        rule({"from": DAY + "T00:00:00", "kind": "daily"}),
        rule({"from": NEXT, "kind": "daily"}, {"from": DAY, "kind": "daily"}),
        rule({"from": DAY, "kind": "daily"}, {"from": DAY, "kind": "daily"}),
    ],
)
def test_a_rule_of_a_wrong_form_is_refused(focus, rows, account, recurrence):
    task = str(uuid4())
    response = focus.post(
        "/task-changes",
        headers=account,
        json={
            "operations": [
                series(task) | {"data": {"title": "Т", "recurrence": recurrence}}
            ]
        },
    )
    assert response.status_code == 422
    assert rows("SELECT id FROM tasks WHERE id = :id", id=task) == []


def test_a_rule_keeps_its_segments_and_changes_on_its_own(focus, rows, account):
    task = str(uuid4())
    kept = rule(
        {"from": DAY, "kind": "days", "days": [1, 4], "time": 540},
        {"from": "2027-01-04", "kind": "weekdays"},
        {"from": "2028-02-29", "kind": "daily", "time": 0},
    )
    answers(
        focus,
        account,
        series(task, kept),
        patch("tasks", task, "title", 1, title="Прогулка в парке"),
    )
    assert rows("SELECT title, recurrence FROM tasks WHERE id = :id", id=task) == [
        {"title": "Прогулка в парке", "recurrence": kept}
    ]
    # Two devices change it differently.
    mac, phone = (rule({"from": DAY, "kind": kind}) for kind in ("daily", "weekdays"))
    assert answers(
        focus,
        account,
        patch("tasks", task, "recurrence", 1, recurrence=mac),
        patch("tasks", task, "recurrence", 1, recurrence=phone),
    ) == [
        {"status": "applied", "revisions": {"recurrence": 3}},
        {
            "status": "conflict",
            "confirmed": {"recurrence": mac},
            "revisions": {"recurrence": 3},
        },
    ]


def test_a_subtask_does_not_repeat_by_itself(focus, account, task):
    child = str(uuid4())
    data = {"title": "Шаг", "parent_id": task}
    assert answers(
        focus,
        account,
        operation("tasks", "put", child, data={**data, "recurrence": rule()}),
    ) == [INVALID]
    answers(focus, account, operation("tasks", "put", child, data=data))
    assert answers(
        focus, account, patch("tasks", child, "recurrence", 1, recurrence=rule())
    ) == [INVALID]


def test_a_one_off_task_becomes_a_series_with_its_occurrence(focus, rows, account):
    task, occurrence = str(uuid4()), str(uuid4())
    answers(
        focus,
        account,
        operation("tasks", "put", task, data={"title": "Прогулка"}),
        operation(
            "task_occurrences",
            "put",
            occurrence,
            data={"task_id": task, "scheduled_on": DAY, "planned_time": 540},
        ),
    )
    # A client from before repeats marks and moves it, not knowing that it repeats by now.
    assert answers(
        focus,
        account,
        patch("tasks", task, "recurrence", 1, recurrence=rule()),
        patch("task_occurrences", occurrence, "completed", 1, completed=True),
        patch("task_occurrences", occurrence, "schedule", 1, scheduled_on=NEXT),
        patch("tasks", task, "title", 1, title="Прогулка в парке"),
    ) == [
        {"status": "applied", "revisions": {"recurrence": 2}},
        {"status": "applied", "revisions": {"completed": 2}},
        {"status": "applied", "revisions": {"schedule": 3}},
        {"status": "applied", "revisions": {"title": 3}},
    ]
    assert rows(
        "SELECT period, scheduled_on::text, completed FROM task_occurrences"
        " WHERE task_id = :id",
        id=task,
    ) == [{"period": None, "scheduled_on": NEXT, "completed": True}]


def test_undoing_the_creation_of_a_series_leaves_no_day_of_it(
    focus, rows, account, task
):
    answers(focus, account, done(task), done(task, NEXT))
    # The device that undoes it knows of none of them.
    assert answers(focus, account, operation("tasks", "delete", task)) == [
        {"status": "applied", "revisions": {}}
    ]
    assert rows(STORED, task=task) == []
    assert answers(focus, account, done(task)) == [REFUSED]


def test_the_migration_goes_back_and_forth_with_the_days_kept(
    database_url, focus, rows, account, task, monkeypatch
):
    unmarked = str(uuid4())
    answers(focus, account, series(unmarked), done(task), of_day(task, NEXT))
    monkeypatch.setenv("FOCUS_DATABASE_URL", database_url)
    config = Config(os.path.join(FOCUS_ROOT, "alembic.ini"))
    command.downgrade(config, "0011")
    command.upgrade(config, "head")
    assert [
        (stored["source_on"], stored["scheduled_on"], stored["completed"])
        for stored in rows(STORED.replace("BY source_on", "BY scheduled_on"), task=task)
    ] == [(None, DAY, True), (None, NEXT, False)]
    assert [stored["scheduled_on"] for stored in rows(STORED, task=unmarked)] == [DAY]
