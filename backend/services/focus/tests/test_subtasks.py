"""Subtasks: the parent of a task and of its occurrence through `POST /task-changes`."""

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

NOW = "2026-12-23T10:00:00.000Z"
REFUSED = {"status": "rejected", "reason": "refused"}
INVALID = {"status": "rejected", "reason": "invalid"}
DONE = {"status": "applied", "revisions": {}}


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


def operation(table, op, row_id, **fields):
    return {"id": str(uuid4()), "table": table, "op": op, "row_id": row_id, **fields}


def put(table, row_id, **data):
    return operation(table, "put", row_id, data=data)


def patch(table, row_id, group, revision, **data):
    return operation(table, "patch", row_id, data=data, expected={group: revision})


def send(focus, account, *operations):
    return focus.post(
        "/task-changes", headers=account, json={"operations": list(operations)}
    )


def answers(focus, account, *operations):
    response = send(focus, account, *operations)
    assert response.status_code == 200, response.text
    return [
        {key: value for key, value in outcome.items() if key != "id"}
        for outcome in response.json()["outcomes"]
    ]


def statuses(focus, account, *operations):
    return [
        answer.get("reason", answer["status"])
        for answer in answers(focus, account, *operations)
    ]


def created(task, occurrence, title="Собрать макет", day="2026-12-23"):
    return [
        put("tasks", task, title=title),
        put("task_occurrences", occurrence, task_id=task, scheduled_on=day),
    ]


def of_parent(task, parent_occurrence):
    """The only id of the occurrence of a subtask that belongs to one of its parent."""
    return str(uuid5(UUID(task), parent_occurrence))


def added(task, parent, parent_occurrence, title="Собрать черновик"):
    return [
        put("tasks", task, title=title, parent_id=parent),
        put(
            "task_occurrences",
            of_parent(task, parent_occurrence),
            task_id=task,
            parent_occurrence_id=parent_occurrence,
        ),
    ]


def ids(count):
    return [str(uuid4()) for _ in range(count)]


CHILD = (
    "SELECT t.title, t.parent_id::text, o.parent_occurrence_id::text, o.completed"
    " FROM tasks t JOIN task_occurrences o ON o.task_id = t.id WHERE t.id = :id"
)


def test_a_task_is_created_with_its_subtasks_in_one_transaction(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, child = ids(3)
    creation = [
        *created(task, occurrence),
        *added(child, task, occurrence),
    ]
    first = send(focus, account, *creation)
    assert [outcome["status"] for outcome in first.json()["outcomes"]] == [
        "applied"
    ] * 4
    assert send(focus, account, *creation).json() == first.json()
    assert rows(CHILD, id=child) == [
        {
            "title": "Собрать черновик",
            "parent_id": task,
            "parent_occurrence_id": occurrence,
            "completed": False,
        }
    ]


def test_the_marks_of_a_parent_and_its_subtask_do_not_meet(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, child = ids(3)
    child_occurrence = of_parent(child, occurrence)
    send(
        focus,
        account,
        *created(task, occurrence),
        *added(child, task, occurrence),
    )
    # Two devices, each on what it saw first.
    for marked in (occurrence, child_occurrence):
        assert answers(
            focus,
            account,
            patch("task_occurrences", marked, "completed", 1, completed=True),
        ) == [{"status": "applied", "revisions": {"completed": 2}}]
    assert rows(CHILD, id=child)[0]["completed"] is True


def test_a_subtask_has_no_subtasks_project_or_schedule_of_its_own(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, child, project, other = ids(5)
    child_occurrence = of_parent(child, occurrence)
    send(
        focus,
        account,
        put("projects", project, name="Студия"),
        *created(task, occurrence),
        *added(child, task, occurrence),
    )
    assert (
        statuses(
            focus,
            account,
            put("tasks", str(uuid4()), title="Внук", parent_id=child),
            put("tasks", str(uuid4()), title="Шаг", parent_id=task, project_id=project),
            patch("tasks", child, "project", 1, project_id=project),
            patch(
                "task_occurrences",
                child_occurrence,
                "schedule",
                1,
                scheduled_on="2026-12-24",
            ),
            put("tasks", other, title="Другой шаг", parent_id=task),
            # An occurrence of a subtask belongs to one of its parent, and only such one does.
            put("task_occurrences", str(uuid4()), task_id=other),
            put(
                "task_occurrences",
                str(uuid4()),
                task_id=other,
                parent_occurrence_id=child_occurrence,
            ),
            put(
                "task_occurrences",
                str(uuid4()),
                task_id=task,
                parent_occurrence_id=occurrence,
            ),
            put(
                "task_occurrences",
                str(uuid4()),
                task_id=other,
                parent_occurrence_id=occurrence,
                scheduled_on="2026-12-24",
            ),
        )
        == ["invalid"] * 4 + ["applied"] + ["invalid"] * 4
    )
    assert rows(
        "SELECT project_id FROM tasks WHERE id = :id AND project_id IS NULL", id=child
    )


def test_a_subtask_never_goes_to_another_parent(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, child, other, other_occurrence = ids(5)
    send(
        focus,
        account,
        *created(task, occurrence),
        *created(other, other_occurrence),
        *added(child, task, occurrence),
    )
    moved = operation(
        "tasks", "patch", child, data={"parent_id": other}, expected={"title": 1}
    )
    assert send(focus, account, moved).status_code == 422
    assert statuses(
        focus, account, put("tasks", child, title="Собрать черновик", parent_id=other)
    ) == ["refused"]
    assert rows(CHILD, id=child)[0]["parent_id"] == task


def test_b_adds_no_subtask_to_a_task_of_a(focus, rows, keys):
    a, b = headers(keys[0]), headers(keys[0])
    task, occurrence, own = ids(3)
    send(focus, a, *created(task, occurrence))
    send(focus, b, put("tasks", own, title="Задача B"))
    # A task of another account looks like a missing one.
    for parent, parent_occurrence in ((task, occurrence), ids(2)):
        assert answers(focus, b, *added(*ids(1), parent, parent_occurrence)) == [
            REFUSED,
            REFUSED,
        ]
        assert answers(
            focus,
            b,
            put(
                "task_occurrences",
                of_parent(own, parent_occurrence),
                task_id=own,
                parent_occurrence_id=parent_occurrence,
            ),
        ) == [REFUSED]
    assert rows("SELECT id FROM tasks WHERE parent_id = :id", id=task) == []


def test_a_deleted_parent_leaves_its_subtasks_as_they_are(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, child, late = ids(4)
    send(
        focus,
        account,
        *created(task, occurrence),
        *added(child, task, occurrence),
    )
    # A subtask added on another device meanwhile is kept with its deleted parent.
    assert (
        statuses(
            focus,
            account,
            patch("tasks", task, "deleted", 1, deleted_at=NOW),
            *added(late, task, occurrence, title="Поздний шаг"),
        )
        == ["applied"] * 3
    )
    assert (
        rows(
            "SELECT id FROM tasks WHERE parent_id = :id AND deleted_at IS NOT NULL",
            id=task,
        )
        == []
    )


def test_undoing_the_creation_of_a_parent_leaves_no_subtask(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, child, label = ids(4)
    send(
        focus,
        account,
        *created(task, occurrence),
        *added(child, task, occurrence),
        put("labels", label, name="дизайн"),
    )
    # A client from before subtasks deletes what it knows of.
    assert answers(
        focus,
        account,
        operation("task_occurrences", "delete", occurrence),
        operation("tasks", "delete", task),
    ) == [DONE, DONE]
    assert rows(CHILD, id=child) == []
    assert rows("SELECT id FROM tasks WHERE id = :id", id=child) == []
    # One added on another device before it knew has nowhere to go.
    assert answers(focus, account, *added(*ids(1), task, occurrence)) == [
        REFUSED,
        REFUSED,
    ]


def test_the_migration_goes_back_and_forth_with_the_tasks_kept(
    database_url, focus, rows, keys, monkeypatch
):
    account = headers(keys[0])
    task, occurrence, child = ids(3)
    send(
        focus,
        account,
        *created(task, occurrence),
        *added(child, task, occurrence),
    )
    monkeypatch.setenv("FOCUS_DATABASE_URL", database_url)
    config = Config(os.path.join(FOCUS_ROOT, "alembic.ini"))
    command.downgrade(config, "0010")
    command.upgrade(config, "head")
    # The subtask stays as a task of its own.
    assert rows(CHILD, id=child) == [
        {
            "title": "Собрать черновик",
            "parent_id": None,
            "parent_occurrence_id": None,
            "completed": False,
        }
    ]


def test_the_id_of_the_occurrence_of_a_subtask_comes_from_its_pair(focus, rows, keys):
    account = headers(keys[0])
    task, occurrence, child = ids(3)
    send(
        focus,
        account,
        *created(task, occurrence),
        put("tasks", child, title="Шаг", parent_id=task),
    )
    # Two devices that make the occurrence of one step make one row.
    data = {"task_id": child, "parent_occurrence_id": occurrence}
    derived = of_parent(child, occurrence)
    assert statuses(
        focus,
        account,
        put("task_occurrences", str(uuid4()), **data),
        put("task_occurrences", derived, **data),
        put("task_occurrences", derived, **data),
    ) == ["invalid", "applied", "applied"]
    assert rows(
        "SELECT id::text FROM task_occurrences WHERE task_id = :id", id=child
    ) == [{"id": derived}]


def test_a_subtask_that_meets_the_deletion_of_its_parent_is_refused(
    database_url, focus, rows, keys
):
    account = headers(keys[0])
    task, occurrence, child = ids(3)
    send(focus, account, *created(task, occurrence))
    engine = create_engine(database_url)
    with ThreadPoolExecutor() as pool, engine.begin() as deleting:
        deleting.execute(text("DELETE FROM tasks WHERE id = :id"), {"id": task})
        adding = pool.submit(
            answers, focus, account, put("tasks", child, title="Шаг", parent_id=task)
        )
        with pytest.raises(TimeoutError):
            adding.result(timeout=0.5)
        deleting.commit()
        assert adding.result(timeout=5) == [REFUSED]
    engine.dispose()
    assert rows("SELECT id FROM tasks WHERE id = :id", id=child) == []
