"""The name of the profile of an account through `POST /task-changes` (#238)."""

import os
from uuid import UUID, uuid4, uuid5

import pytest
from alembic import command
from alembic.config import Config
from conftest import FOCUS_ROOT
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from tokens import headers

from focus.app import create_app

A, B = str(uuid4()), str(uuid4())


@pytest.fixture
def focus(database_url, key_endpoint):
    with TestClient(create_app(database_url)) as client:
        yield client


@pytest.fixture
def rows(database_url):
    engine = create_engine(database_url)

    def read():
        with engine.connect() as connection:
            found = connection.execute(
                text(
                    "SELECT owner_id::text, display_name, display_name_revision AS revision"
                    " FROM profiles WHERE owner_id IN (:a, :b) ORDER BY display_name"
                ),
                {"a": A, "b": B},
            )
            return [tuple(row) for row in found]

    yield read
    with engine.begin() as connection:
        connection.execute(text("DELETE FROM profiles"))
    engine.dispose()


def profile_of(account):
    return str(uuid5(UUID(account), "profile"))


def send(focus, account, keys, op, row_id, **fields):
    operation = {
        **{"id": str(uuid4()), "table": "profiles", "op": op, "row_id": row_id},
        **fields,
    }
    response = focus.post(
        "/task-changes",
        headers=headers(keys[0], sub=account),
        json={"operations": [operation]},
    )
    if response.status_code != 200:
        return response.status_code
    [outcome] = response.json()["outcomes"]
    return {key: value for key, value in outcome.items() if key != "id"}


def name(focus, account, keys, value, row_id=None):
    return send(
        *(focus, account, keys, "put", row_id or profile_of(account)),
        data={"display_name": value},
    )


def applied(revision):
    return {"status": "applied", "revisions": {"display_name": revision}}


def rejected(reason):
    return {"status": "rejected", "reason": reason}


def test_an_account_has_one_name_that_changes_by_its_revision(focus, keys, rows):
    assert name(focus, A, keys, "  Анна  ") == applied(2)
    changed = send(
        *(focus, A, keys, "patch", profile_of(A)),
        data={"display_name": None},
        expected={"display_name": 2},
    )
    assert changed == applied(3)
    assert rows() == [(A, None, 3)]
    # A name of an older revision is not overwritten in silence.
    late = send(
        *(focus, A, keys, "patch", profile_of(A)),
        data={"display_name": "Аня"},
        expected={"display_name": 2},
    )
    assert late == {
        "status": "conflict",
        "confirmed": {"display_name": None},
        "revisions": {"display_name": 3},
    }


def test_the_first_names_of_two_devices_make_one_row(focus, keys, rows):
    assert name(focus, A, keys, "Анна") == applied(2)
    assert name(focus, A, keys, "Анна") == applied(2)
    assert name(focus, A, keys, "Аня")["status"] == "conflict"
    # A device without a name chooses nothing.
    assert send(focus, A, keys, "put", profile_of(A), data={}) == applied(2)
    assert rows() == [(A, "Анна", 2)]


def test_nobody_names_another_account(focus, keys, rows):
    assert name(focus, A, keys, "Анна") == applied(2)
    assert name(focus, B, keys, "Борис", profile_of(A)) == rejected("invalid")
    assert name(focus, B, keys, "Борис", str(uuid4())) == rejected("invalid")
    change = {"data": {"display_name": "Борис"}, "expected": {"display_name": 2}}
    assert send(focus, B, keys, "patch", profile_of(A), **change) == rejected("refused")
    # It is named anew, not deleted.
    assert send(focus, A, keys, "delete", profile_of(A)) == rejected("refused")
    assert name(focus, B, keys, "Борис") == applied(2)
    assert rows() == [(A, "Анна", 2), (B, "Борис", 2)]


@pytest.mark.parametrize(
    "value", ["", "   ", "\u0085", "\u200b \u2060", "\ufeff", "я" * 49, "а\x00б"]
)
def test_a_name_has_from_1_to_48_characters(focus, keys, rows, value):
    assert name(focus, A, keys, value) == 422
    assert rows() == []


def test_a_name_counts_its_characters_and_not_its_bytes(focus, keys, rows):
    assert name(focus, A, keys, "🦊" * 48) == applied(2)
    assert len(rows()) == 1


def test_the_migration_goes_back_and_forth(
    database_url, focus, keys, rows, monkeypatch
):
    assert name(focus, A, keys, "Анна") == applied(2)
    monkeypatch.setenv("FOCUS_DATABASE_URL", database_url)
    config = Config(os.path.join(FOCUS_ROOT, "alembic.ini"))
    command.downgrade(config, "0015")
    command.upgrade(config, "head")
    assert rows() == []
    assert name(focus, A, keys, "Анна") == applied(2)
