"""A table joins `POST /task-changes` by its description in the registry alone."""

from typing import Annotated
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import Field
from sqlalchemy import create_engine, text
from tokens import headers

from focus.app import create_app
from focus.task_changes.synced_table import Column, Group, SyncedTable
from focus.task_changes.tables import TASK_TABLES

# Stand-ins for the tables of later slices: notes of a task that can be deleted and that every
# device has empty until one of them writes it, and results that are only ever inserted.
NOTES = SyncedTable(
    "registry_test_notes",
    columns=(
        Column("task_id", UUID),
        Column("body", Annotated[str, Field(max_length=100)], default=""),
    ),
    groups=(Group("body", "body_revision", ("body",)),),
    references={"task_id": "tasks"},
    delete=True,
    computed=lambda _row: {"body": ""},
)
RESULTS = SyncedTable(
    "registry_test_results",
    columns=(Column("minutes", Annotated[int, Field(gt=0)]),),
)


@pytest.fixture(scope="module")
def database(database_url):
    engine = create_engine(database_url)
    with engine.begin() as connection:
        connection.execute(
            text(
                """
                CREATE TABLE IF NOT EXISTS registry_test_notes (
                    id uuid PRIMARY KEY,
                    owner_id uuid NOT NULL,
                    version bigint NOT NULL DEFAULT 1,
                    task_id uuid NOT NULL REFERENCES tasks (id),
                    body text NOT NULL,
                    body_revision bigint NOT NULL DEFAULT 1
                );
                CREATE TABLE IF NOT EXISTS registry_test_results (
                    id uuid PRIMARY KEY,
                    owner_id uuid NOT NULL,
                    version bigint NOT NULL DEFAULT 1,
                    minutes integer NOT NULL
                );
                """
            )
        )
    yield engine
    with engine.begin() as connection:
        connection.execute(
            text("DROP TABLE registry_test_notes; DROP TABLE registry_test_results;")
        )
    engine.dispose()


@pytest.fixture
def focus(database_url, database, key_endpoint):
    app = create_app(database_url, tables=(*TASK_TABLES, NOTES, RESULTS))
    with TestClient(app) as client:
        yield client


def operation(table, op, row_id, **fields):
    return {"id": str(uuid4()), "table": table, "op": op, "row_id": row_id, **fields}


def answers(focus, account, *operations):
    response = focus.post(
        "/task-changes", headers=account, json={"operations": list(operations)}
    )
    assert response.status_code == 200, response.text
    return [
        {key: value for key, value in outcome.items() if key != "id"}
        for outcome in response.json()["outcomes"]
    ]


def test_a_described_table_takes_creations_changes_and_deletions(focus, database, keys):
    account = headers(keys[0])
    task, note = str(uuid4()), str(uuid4())
    assert answers(
        focus,
        account,
        operation("tasks", "put", task, data={"title": "Задача"}),
        operation("registry_test_notes", "put", note, data={"task_id": task}),
        operation(
            "registry_test_notes",
            "patch",
            note,
            data={"body": "Заметка"},
            expected={"body": 1},
        ),
    ) == [
        {
            "status": "applied",
            "revisions": {
                "title": 1,
                "priority": 1,
                "note": 1,
                "project": 1,
                "recurrence": 1,
                "pomodoro_plan": 1,
                "deleted": 1,
            },
        },
        {"status": "applied", "revisions": {"body": 1}},
        {"status": "applied", "revisions": {"body": 2}},
    ]
    # A repeated creation is a change of what every device computed, its first revision.
    assert answers(
        focus,
        account,
        operation(
            "registry_test_notes", "put", note, data={"task_id": task, "body": "Иначе"}
        ),
    ) == [
        {
            "status": "conflict",
            "confirmed": {"body": "Заметка"},
            "revisions": {"body": 2},
        }
    ]
    # Another account cannot attach a note to the task, nor delete the note.
    stranger = headers(keys[0])
    assert answers(
        focus,
        stranger,
        operation("registry_test_notes", "put", str(uuid4()), data={"task_id": task}),
        operation("registry_test_notes", "delete", note),
    ) == [
        {"status": "rejected", "reason": "refused"},
        {"status": "rejected", "reason": "refused"},
    ]
    # The note must outlive its task: the task is not deleted while the note is there.
    assert answers(focus, account, operation("tasks", "delete", task)) == [
        {"status": "rejected", "reason": "refused"}
    ]
    assert answers(
        focus,
        account,
        operation("registry_test_notes", "delete", note),
        operation("registry_test_notes", "delete", note),
    ) == [
        {"status": "applied", "revisions": {}},
        {"status": "applied", "revisions": {}},
    ]
    with database.connect() as connection:
        assert (
            connection.execute(
                text("SELECT count(*) FROM registry_test_notes WHERE task_id = :id"),
                {"id": task},
            ).scalar_one()
            == 0
        )


def test_an_insert_only_table_refuses_changes_as_invalid(focus, keys):
    account = headers(keys[0])
    result = str(uuid4())
    assert answers(
        focus,
        account,
        operation("registry_test_results", "put", result, data={"minutes": 25}),
        operation(
            "registry_test_results", "patch", result, data={"minutes": 5}, expected={}
        ),
        operation("registry_test_results", "delete", result),
    ) == [
        {"status": "applied", "revisions": {}},
        {"status": "rejected", "reason": "invalid"},
        {"status": "rejected", "reason": "invalid"},
    ]
