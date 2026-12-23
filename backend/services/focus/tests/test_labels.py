"""Labels and their links with tasks through `POST /task-changes`."""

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

NOW = "2026-12-24T09:00:00.000Z"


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


def patch(row_id, group, revision, **data):
    return operation("labels", "patch", row_id, data=data, expected={group: revision})


def link_id(task, label):
    return str(uuid5(UUID(task), label))


def link(task, label):
    return put("task_labels", link_id(task, label), task_id=task, label_id=label)


def unlink(task, label):
    return operation("task_labels", "delete", link_id(task, label))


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


CREATED = {"status": "applied", "revisions": {"name": 1, "color": 1, "deleted": 1}}
DONE = {"status": "applied", "revisions": {}}
REFUSED = {"status": "rejected", "reason": "refused"}
INVALID = {"status": "rejected", "reason": "invalid"}
LABEL = (
    "SELECT name, color, deleted_at IS NOT NULL AS deleted FROM labels WHERE id = :id"
)
LABELS_OF = (
    "SELECT label_id::text FROM task_labels WHERE task_id = :task ORDER BY label_id"
)


def create_labelled_task(focus, account):
    task, label = str(uuid4()), str(uuid4())
    assert answers(
        focus,
        account,
        put("tasks", task, title="Собрать макет"),
        put("labels", label, name="  дизайн "),
        link(task, label),
    )[1:] == [CREATED, DONE]
    return task, label


def test_a_label_and_its_link_are_created_once_for_the_token_owner(focus, rows, keys):
    owner = str(uuid4())
    account = headers(keys[0], sub=owner)
    task, label = create_labelled_task(focus, account)
    # The same label given to the same task on two devices is one link.
    assert answers(focus, account, link(task, label), link(task, label)) == [DONE, DONE]
    assert rows(
        "SELECT id::text, owner_id::text, label_id::text FROM task_labels WHERE task_id = :task",
        task=task,
    ) == [{"id": link_id(task, label), "owner_id": owner, "label_id": label}]
    assert rows(LABEL, id=label) == [
        {"name": "дизайн", "color": None, "deleted": False}
    ]
    assert answers(focus, account, unlink(task, label), unlink(task, label)) == [
        DONE,
        DONE,
    ]
    assert rows(LABELS_OF, task=task) == []


def test_the_id_of_a_link_comes_from_its_pair(focus, rows, keys):
    account = headers(keys[0])
    task, label = create_labelled_task(focus, account)
    other = str(uuid4())
    # An id that belongs to another pair would keep that pair from its owner.
    assert answers(
        focus,
        account,
        put("tasks", other, title="Другая"),
        put("task_labels", str(uuid4()), task_id=other, label_id=label),
        put(
            "task_labels",
            link_id(str(uuid4()), label),
            task_id=other,
            label_id=label,
        ),
    )[1:] == [INVALID, INVALID]
    assert rows(LABELS_OF, task=other) == []


def test_a_deleted_label_takes_no_links_until_it_is_restored(focus, rows, keys):
    account = headers(keys[0])
    task, label = create_labelled_task(focus, account)
    other = str(uuid4())
    assert answers(
        focus,
        account,
        put("tasks", other, title="Другая"),
        patch(label, "deleted", 1, deleted_at=NOW),
        unlink(task, label),
    )[1:] == [{"status": "applied", "revisions": {"deleted": 2}}, DONE]
    # Another device gave the label to a task before it knew; its other changes still apply.
    assert answers(
        focus,
        account,
        link(other, label),
        operation(
            "tasks",
            "patch",
            other,
            data={"title": "Другая задача"},
            expected={"title": 1},
        ),
    ) == [REFUSED, {"status": "applied", "revisions": {"title": 2}}]
    assert rows(LABELS_OF, task=other) == []
    # The undo: the same label with the same links.
    assert answers(
        focus,
        account,
        patch(label, "deleted", 2, deleted_at=None),
        link(task, label),
    ) == [{"status": "applied", "revisions": {"deleted": 3}}, DONE]
    assert rows(LABELS_OF, task=task) == [{"label_id": label}]


def test_a_link_waits_for_a_deletion_that_runs_meanwhile(
    database_url, focus, rows, keys
):
    account = headers(keys[0])
    task, label = create_labelled_task(focus, account)
    other = str(uuid4())
    send(focus, account, put("tasks", other, title="Другая"))
    engine = create_engine(database_url)
    with ThreadPoolExecutor() as pool, engine.begin() as deleting:
        deleting.execute(
            text("UPDATE labels SET deleted_at = now() WHERE id = :id"), {"id": label}
        )
        linking = pool.submit(answers, focus, account, link(other, label))
        with pytest.raises(TimeoutError):
            linking.result(timeout=0.5)
        deleting.commit()
        assert linking.result(timeout=5) == [REFUSED]
    engine.dispose()
    assert rows(LABELS_OF, task=other) == []


def test_a_new_name_joins_a_deletion_on_another_device(focus, rows, keys):
    account = headers(keys[0])
    _, label = create_labelled_task(focus, account)
    assert [
        answer["status"]
        for answer in answers(
            focus,
            account,
            patch(label, "deleted", 1, deleted_at=NOW),
            patch(label, "name", 1, name="макеты"),
            patch(label, "color", 1, color="violet"),
        )
    ] == ["applied"] * 3
    assert rows(LABEL, id=label) == [
        {"name": "макеты", "color": "violet", "deleted": True}
    ]
    assert answers(focus, account, patch(label, "name", 1, name="работа")) == [
        {
            "status": "conflict",
            "confirmed": {"name": "макеты"},
            "revisions": {"name": 3},
        }
    ]


def test_the_labels_of_another_account_look_like_missing_ones(focus, rows, keys):
    a, b = headers(keys[0]), headers(keys[0])
    task_of_a, label_of_a = create_labelled_task(focus, a)
    task_of_b, label_of_b = create_labelled_task(focus, b)
    missing = str(uuid4())
    for label in (label_of_a, missing):
        assert (
            answers(
                focus,
                b,
                link(task_of_b, label),
                patch(label, "name", 1, name="Чужая"),
                patch(label, "deleted", 1, deleted_at=NOW),
            )
            == [REFUSED] * 3
        )
    assert (
        answers(
            focus,
            b,
            link(task_of_a, label_of_b),
            unlink(task_of_a, label_of_a),
            put("labels", label_of_a, name="дизайн"),
        )
        == [REFUSED] * 3
    )
    assert rows(LABEL, id=label_of_a) == [
        {"name": "дизайн", "color": None, "deleted": False}
    ]
    assert rows(LABELS_OF, task=task_of_a) == [{"label_id": label_of_a}]
    assert rows(LABELS_OF, task=task_of_b) == [{"label_id": label_of_b}]


def test_a_task_goes_for_good_with_its_links(focus, rows, keys):
    account = headers(keys[0])
    task, label = create_labelled_task(focus, account)
    # A client from before labels undoes a creation without a word about the links.
    assert answers(focus, account, operation("tasks", "delete", task)) == [DONE]
    assert rows(LABELS_OF, task=task) == []
    assert len(rows(LABEL, id=label)) == 1


def test_a_label_is_never_deleted_for_good_nor_a_link_changed(focus, rows, keys):
    account = headers(keys[0])
    task, label = create_labelled_task(focus, account)
    changed = operation(
        "task_labels", "patch", link_id(task, label), data={}, expected={}
    )
    assert answers(focus, account, operation("labels", "delete", label), changed) == [
        REFUSED,
        INVALID,
    ]
    assert rows(LABELS_OF, task=task) == [{"label_id": label}]


@pytest.mark.parametrize(
    "data",
    [
        {"name": "   "},
        {"name": "я" * 101},
        {"name": "диз\0айн"},
        {"name": None},
        {"name": "дизайн", "color": "#ff0000"},
    ],
)
def test_an_invalid_name_or_colour_is_invalid_data(focus, rows, keys, data):
    label = str(uuid4())
    assert (
        send(focus, headers(keys[0]), put("labels", label, **data)).status_code == 422
    )
    assert rows(LABEL, id=label) == []


def test_the_migration_goes_back_and_forth_with_the_tasks_kept(
    database_url, focus, rows, keys, monkeypatch
):
    account = headers(keys[0])
    task, label = create_labelled_task(focus, account)
    monkeypatch.setenv("FOCUS_DATABASE_URL", database_url)
    config = Config(os.path.join(FOCUS_ROOT, "alembic.ini"))
    command.downgrade(config, "0009")
    command.upgrade(config, "head")
    assert rows("SELECT title FROM tasks WHERE id = :id", id=task) == [
        {"title": "Собрать макет"}
    ]
    assert rows(LABEL, id=label) == []
