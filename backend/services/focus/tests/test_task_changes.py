from uuid import uuid4

import pytest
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
