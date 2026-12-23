"""Projects and the project of a task through `POST /task-changes`."""

import os
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from conftest import FOCUS_ROOT
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from tokens import headers

from focus.app import create_app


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


CREATED = {"status": "applied", "revisions": {"name": 1, "color": 1, "archived": 1}}
REFUSED = {"status": "rejected", "reason": "refused"}
PROJECT = "SELECT name, color, archived FROM projects WHERE id = :id"
PROJECT_OF = "SELECT project_id::text FROM tasks WHERE id = :id"


def test_a_project_and_its_task_are_created_once_for_the_token_owner(focus, rows, keys):
    owner = str(uuid4())
    account = headers(keys[0], sub=owner)
    project, task = str(uuid4()), str(uuid4())
    creation = [
        put("projects", project, name="  Студия "),
        put("tasks", task, title="Собрать макет", project_id=project),
    ]
    first = send(focus, account, *creation)
    assert answers(focus, account, *creation)[0] == CREATED
    assert send(focus, account, *creation).json() == first.json()
    # A new operation with the same creation changes nothing either.
    assert answers(focus, account, put("projects", project, name="Студия")) == [CREATED]
    assert rows(
        "SELECT owner_id::text, name, color, archived,"
        " now() - created_at < interval '1 min' AS recent"
        " FROM projects WHERE id = :id",
        id=project,
    ) == [
        {
            "owner_id": owner,
            "name": "Студия",
            "color": None,
            "archived": False,
            "recent": True,
        }
    ]
    assert rows(PROJECT_OF, id=task) == [{"project_id": project}]


def test_a_task_takes_another_project_and_leaves_it(focus, rows, keys):
    account = headers(keys[0])
    studio, home, task = str(uuid4()), str(uuid4()), str(uuid4())
    send(
        focus,
        account,
        put("projects", studio, name="Студия"),
        put("projects", home, name="Личное"),
        # An earlier client creates a task without the column.
        put("tasks", task, title="Собрать макет"),
    )
    assert rows(PROJECT_OF, id=task) == [{"project_id": None}]
    assert answers(focus, account, patch("tasks", task, "project", 1, project_id=home))[
        0
    ]["revisions"] == {"project": 2}
    # Another group of the task still has its revision.
    assert answers(focus, account, patch("tasks", task, "title", 1, title="Макет")) == [
        {"status": "applied", "revisions": {"title": 3}}
    ]
    assert answers(
        focus, account, patch("tasks", task, "project", 1, project_id=studio)
    ) == [
        {
            "status": "conflict",
            "confirmed": {"project_id": home},
            "revisions": {"project": 2},
        }
    ]
    answers(focus, account, patch("tasks", task, "project", 2, project_id=None))
    assert rows(PROJECT_OF, id=task) == [{"project_id": None}]


def test_the_project_of_another_account_looks_like_a_missing_one(focus, rows, keys):
    a, b = headers(keys[0]), headers(keys[0])
    of_a, task = str(uuid4()), str(uuid4())
    send(focus, a, put("projects", of_a, name="Студия"))
    send(focus, b, put("tasks", task, title="Задача B"))
    for project in (of_a, str(uuid4())):
        assert (
            answers(
                focus,
                b,
                put("tasks", str(uuid4()), title="Ещё одна", project_id=project),
                patch("tasks", task, "project", 1, project_id=project),
                patch("projects", project, "name", 1, name="Чужое"),
                patch("projects", project, "archived", 1, archived=True),
            )
            == [REFUSED] * 4
        )
    assert answers(focus, b, put("projects", of_a, name="Студия")) == [REFUSED]
    assert rows(PROJECT, id=of_a) == [
        {"name": "Студия", "color": None, "archived": False}
    ]
    assert rows(PROJECT_OF, id=task) == [{"project_id": None}]


def test_changes_of_different_groups_of_a_project_are_all_kept(focus, rows, keys):
    account = headers(keys[0])
    project = str(uuid4())
    send(focus, account, put("projects", project, name="Студия", color="studio"))
    # A new name on one device, a colour and the archive on another, from what each had.
    assert [
        answer["status"]
        for answer in answers(
            focus,
            account,
            patch("projects", project, "name", 1, name="Студия дизайна"),
            patch("projects", project, "color", 1, color="violet"),
            patch("projects", project, "archived", 1, archived=True),
        )
    ] == ["applied"] * 3
    assert rows(PROJECT, id=project) == [
        {"name": "Студия дизайна", "color": "violet", "archived": True}
    ]
    assert answers(
        focus, account, patch("projects", project, "name", 1, name="Дом")
    ) == [
        {
            "status": "conflict",
            "confirmed": {"name": "Студия дизайна"},
            "revisions": {"name": 2},
        }
    ]
    answers(
        focus,
        account,
        patch("projects", project, "color", 3, color=None),
        patch("projects", project, "archived", 4, archived=False),
    )
    assert rows(PROJECT, id=project) == [
        {"name": "Студия дизайна", "color": None, "archived": False}
    ]


@pytest.mark.parametrize(
    "data",
    [
        {"name": "   "},
        {"name": "я" * 201},
        {"name": "Сту\0дия"},
        {"name": None},
        {"name": "Студия", "color": "#ff0000"},
        {"name": "Студия", "archived": None},
    ],
)
def test_an_invalid_name_or_colour_is_invalid_data(focus, rows, keys, data):
    project = str(uuid4())
    response = send(focus, headers(keys[0]), put("projects", project, **data))
    assert response.status_code == 422
    assert rows(PROJECT, id=project) == []


def test_a_project_is_never_deleted(focus, rows, keys):
    account = headers(keys[0])
    project = str(uuid4())
    send(focus, account, put("projects", project, name="Студия"))
    assert answers(focus, account, operation("projects", "delete", project)) == [
        REFUSED
    ]
    assert len(rows(PROJECT, id=project)) == 1


def test_the_migration_goes_back_and_forth_with_the_tasks_kept(
    database_url, focus, rows, keys, monkeypatch
):
    account = headers(keys[0])
    project, task = str(uuid4()), str(uuid4())
    send(
        focus,
        account,
        put("projects", project, name="Студия"),
        put("tasks", task, title="Собрать макет", project_id=project),
    )
    monkeypatch.setenv("FOCUS_DATABASE_URL", database_url)
    config = Config(os.path.join(FOCUS_ROOT, "alembic.ini"))
    command.downgrade(config, "0008")
    command.upgrade(config, "head")
    assert rows("SELECT title, project_id FROM tasks WHERE id = :id", id=task) == [
        {"title": "Собрать макет", "project_id": None}
    ]
