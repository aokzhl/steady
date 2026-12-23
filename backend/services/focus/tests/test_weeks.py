"""Occurrences of a week, skipped weeks and the end of a series through `POST /task-changes`."""

import os
from uuid import UUID, uuid4, uuid5

import pytest
from alembic import command
from alembic.config import Config
from conftest import FOCUS_ROOT
from test_repeats import (
    INVALID,
    answers,
    applied,
    of_day,
    operation,
    patch,
    rule,
    series,
)
from test_repeats import account as account
from test_repeats import focus as focus
from test_repeats import rows as rows

MONDAY = "2026-12-21"
THURSDAY = "2026-12-24"
SUNDAY = "2026-12-27"
NEXT_MONDAY = "2026-12-28"
AT = "2026-12-24T09:00:00.000Z"


def week_id(task, monday=MONDAY):
    """The only id of the occurrence of a week, as `occurrenceId` of the package makes it."""
    return str(uuid5(UUID(task), "week/" + monday))


def of_week(task, monday=MONDAY, row_id=None, **data):
    """The first change of a week on a device: its day is not chosen."""
    values = {
        "task_id": task,
        "period": "week",
        "source_on": monday,
        "completed": False,
        "skipped": False,
        **data,
    }
    return operation(
        "task_occurrences", "put", row_id or week_id(task, monday), data=values
    )


STORED = (
    "SELECT period, source_on::text, scheduled_on::text, completed, skipped"
    " FROM task_occurrences WHERE task_id = :task ORDER BY period, source_on"
)


@pytest.fixture
def task(focus, account):
    task = str(uuid4())
    answers(focus, account, series(task, rule({"from": THURSDAY, "kind": "weekly"})))
    return task


def test_a_week_is_one_row_with_a_day_of_it(focus, rows, account, task):
    row = week_id(task)
    assert answers(
        focus,
        account,
        of_week(task, scheduled_on=THURSDAY),
        # Another device marks it before it knows of the day.
        of_week(task, completed=True, completed_at=AT),
        patch("task_occurrences", row, "schedule", 2, scheduled_on=SUNDAY),
        patch("task_occurrences", row, "schedule", 4, scheduled_on=None),
    ) == [
        applied(2, 1),
        applied(2, 3),
        {"status": "applied", "revisions": {"schedule": 4}},
        {"status": "applied", "revisions": {"schedule": 5}},
    ]
    # The Monday as a day of an earlier rule is another occurrence.
    assert answers(focus, account, of_day(task, MONDAY, completed_at=None)) == [
        applied(1, 1)
    ]
    assert [
        (stored["period"], stored["scheduled_on"], stored["completed"])
        for stored in rows(STORED, task=task)
    ] == [("day", MONDAY, False), ("week", None, True)]


def test_a_week_takes_no_day_outside_it(focus, rows, account, task):
    # Another device may have known the series as ended, so the row stays there for its mark.
    def conflict(revision, day):
        return {
            "status": "conflict",
            "confirmed": {"scheduled_on": day, "planned_time": None},
            "revisions": {"schedule": revision},
        }

    assert answers(
        focus,
        account,
        of_week(task, scheduled_on=NEXT_MONDAY),
        of_week(task, scheduled_on="2026-12-20"),
        of_week(task, completed=True, completed_at=AT),
        of_week(task, scheduled_on=SUNDAY),
        patch(
            "task_occurrences", week_id(task), "schedule", 3, scheduled_on=NEXT_MONDAY
        ),
    ) == [
        conflict(1, None),
        conflict(1, None),
        applied(1, 2),
        applied(3, 2),
        conflict(3, SUNDAY),
    ]
    assert (
        answers(
            focus,
            account,
            of_week(task, THURSDAY),
            of_week(task, row_id=str(uuid5(UUID(task), "day/" + MONDAY))),
            of_week(task, planned_time=540),
        )
        == [INVALID] * 3
    )
    assert [
        (stored["scheduled_on"], stored["completed"])
        for stored in rows(STORED, task=task)
    ] == [(SUNDAY, True)]


def test_a_skip_and_a_mark_are_one_choice(focus, rows, account, task):
    row = week_id(task)
    assert answers(focus, account, of_week(task, skipped=True)) == [applied(1, 2)]
    # The same skip on another device changes nothing, the opposite one conflicts.
    assert answers(focus, account, of_week(task, skipped=True)) == [applied(1, 2)]
    assert answers(focus, account, of_week(task, completed=True, completed_at=AT)) == [
        {
            "status": "conflict",
            "confirmed": {"completed": False, "completed_at": None, "skipped": True},
            "revisions": {"completed": 2},
        }
    ]
    assert answers(
        focus,
        account,
        patch("task_occurrences", row, "completed", 2, completed=True),
        patch("task_occurrences", row, "completed", 3, skipped=True),
        patch("task_occurrences", row, "completed", 3, completed=False, skipped=True),
        patch("task_occurrences", row, "completed", 5, skipped=False),
    ) == [
        # A client that does not know of skips marks it over the skip.
        {"status": "applied", "revisions": {"completed": 3}},
        INVALID,
        {"status": "applied", "revisions": {"completed": 4}},
        {
            "status": "conflict",
            "confirmed": {"completed": False, "skipped": True},
            "revisions": {"completed": 4},
        },
    ]
    assert rows(STORED, task=task) == [
        {
            "period": "week",
            "source_on": MONDAY,
            "scheduled_on": None,
            "completed": False,
            "skipped": True,
        }
    ]


def test_the_last_occurrence_of_a_series_is_planned_as_a_one_off_task(
    focus, rows, account, task
):
    row, day = week_id(task), str(uuid4())
    ended = rule({"from": THURSDAY, "kind": "none", "last": "week", "time": 540})
    assert answers(
        focus,
        account,
        of_week(task, scheduled_on=THURSDAY),
        patch("tasks", task, "recurrence", 1, recurrence=ended),
        patch("task_occurrences", row, "schedule", 2, scheduled_on="2027-01-15"),
        # Only the week the series ended with.
        of_week(task, "2026-12-14", scheduled_on="2027-01-15"),
        series(
            day,
            rule(
                {"from": MONDAY, "kind": "daily"},
                {"from": THURSDAY, "kind": "none", "last": "day"},
            ),
        ),
        of_day(day, THURSDAY, scheduled_on=None),
    )[1:4] == [
        {"status": "applied", "revisions": {"recurrence": 2}},
        {"status": "applied", "revisions": {"schedule": 3}},
        {
            "status": "conflict",
            "confirmed": {"scheduled_on": None, "planned_time": None},
            "revisions": {"schedule": 1},
        },
    ]
    assert [stored["scheduled_on"] for stored in rows(STORED, task=task)] == [
        None,
        "2027-01-15",
    ]
    assert [stored["scheduled_on"] for stored in rows(STORED, task=day)] == [None]


def test_two_devices_that_end_and_change_a_series_conflict(focus, account, task):
    ended = rule({"from": THURSDAY, "kind": "none", "last": "week"})
    assert answers(
        focus,
        account,
        patch("tasks", task, "recurrence", 1, recurrence=ended),
        patch(
            "tasks",
            task,
            "recurrence",
            1,
            recurrence=rule({"from": THURSDAY, "kind": "daily"}),
        ),
        # The week was marked under the rule of before: the conflict does not hold it.
        of_week(task, completed=True, completed_at=AT),
    ) == [
        {"status": "applied", "revisions": {"recurrence": 2}},
        {
            "status": "conflict",
            "confirmed": {"recurrence": ended},
            "revisions": {"recurrence": 2},
        },
        applied(1, 2),
    ]


def test_the_migration_goes_back_and_forth_with_the_weeks_kept(
    database_url, focus, rows, account, task, monkeypatch
):
    answers(
        focus,
        account,
        of_week(task, skipped=True),
        of_week(task, NEXT_MONDAY, scheduled_on="2026-12-30"),
    )
    monkeypatch.setenv("FOCUS_DATABASE_URL", database_url)
    config = Config(os.path.join(FOCUS_ROOT, "alembic.ini"))
    command.downgrade(config, "0012")
    command.upgrade(config, "head")
    assert sorted(
        (stored["period"], stored["scheduled_on"], stored["skipped"])
        for stored in rows(STORED, task=task)
    ) == [(None, MONDAY, False), (None, "2026-12-30", False)]
