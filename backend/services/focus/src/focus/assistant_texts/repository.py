"""Queries to the tables of the feature. The caller opens the transaction and ends it.

A row of `unsent_texts` is the mark of a task whose text waits to be sent.
"""

from collections.abc import Collection, Mapping, Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, Row, text

from focus.task_changes.task_texts import KEPT_TASKS, SUBTASKS, TEXTS

# The two locks of an account. The first keeps a consent that has just been heard of apart from the changes of
# that moment: a change either finds the index, or is over before all tasks are taken for it. The second lets the
# texts be read by one process at a time, so that what is read later has a greater number.
TAKING, READING = 341, 342


def keep_new_index_out(connection: Connection, owner: UUID) -> None:
    """No index is taken for the account until the end of the transaction; its other uploads go on."""
    connection.execute(
        text("SELECT pg_advisory_xact_lock_shared(:lock, hashtext(:owner))"),
        {"lock": TAKING, "owner": str(owner)},
    )


def keep_uploads_out(connection: Connection, owner: UUID) -> None:
    """No upload changes the texts of the account until the end of the transaction."""
    lock_account(connection, TAKING, owner)


def keep_readers_out(connection: Connection, owner: UUID) -> None:
    """No other process reads the texts of the account until the end of the transaction."""
    lock_account(connection, READING, owner)


def lock_account(connection: Connection, lock: int, owner: UUID) -> None:
    connection.execute(
        text("SELECT pg_advisory_xact_lock(:lock, hashtext(:owner))"),
        {"lock": lock, "owner": str(owner)},
    )


def mark_tasks(connection: Connection, owner: UUID, tasks: Collection[UUID]) -> None:
    """Only of an account with an index."""
    # The subtasks of a deleted or restored task go or come back with it.
    connection.execute(
        text(
            f"""
            INSERT INTO unsent_texts (owner_id, task_id, change)
            SELECT owner_id, task_id, nextval('text_changes')
            FROM text_indexes, LATERAL (
                SELECT unnest(CAST(:tasks AS uuid[])) AS task_id
                UNION {SUBTASKS}
                ORDER BY task_id
            ) AS changed
            WHERE owner_id = :owner
            ON CONFLICT (owner_id, task_id) DO UPDATE SET change = nextval('text_changes')
            """
        ),
        {"owner": owner, "tasks": list(tasks)},
    )


def mark_all_tasks(connection: Connection, owner: UUID) -> None:
    connection.execute(
        text(
            f"""
            INSERT INTO unsent_texts (owner_id, task_id, change)
            SELECT owner_id, id, nextval('text_changes') FROM ({KEPT_TASKS}) AS kept
            """
        ),
        {"owner": owner},
    )


def delete_marks(connection: Connection, owner: UUID) -> None:
    connection.execute(
        text("DELETE FROM unsent_texts WHERE owner_id = :owner"), {"owner": owner}
    )


def known_indexes(connection: Connection) -> dict[UUID, int]:
    """The ids of the indexes by their accounts."""
    rows = connection.execute(text("SELECT * FROM text_indexes"))
    return {row.owner_id: row.index_id for row in rows}


def add_index(connection: Connection, owner: UUID, index: int) -> None:
    connection.execute(
        text("INSERT INTO text_indexes (owner_id, index_id) VALUES (:owner, :index)"),
        {"owner": owner, "index": index},
    )


def delete_index(connection: Connection, owner: UUID) -> None:
    connection.execute(
        text("DELETE FROM text_indexes WHERE owner_id = :owner"), {"owner": owner}
    )


def unsent_texts(
    connection: Connection, owner: UUID, index: int, limit: int
) -> Sequence[Row[Any]]:
    """The first of those that wait, none when the account has another index by now: `task_id`, `change`, the
    number of this `sending`, and the `title` and the `note`, both NULL when the task is not there any more."""
    return connection.execute(
        text(
            f"""
            SELECT u.task_id, u.change, nextval('text_changes') AS sending, t.title, t.note
            FROM unsent_texts u
            JOIN text_indexes i ON i.owner_id = u.owner_id AND i.index_id = :index
            LEFT JOIN ({TEXTS}) AS t ON t.id = u.task_id
            WHERE u.owner_id = :owner ORDER BY u.change LIMIT :rows
            """
        ),
        {"owner": owner, "index": index, "rows": limit},
    ).all()


def delete_sent_marks(
    connection: Connection, owner: UUID, sent: Mapping[UUID, int]
) -> None:
    """`sent` is the `change` of every task that was sent. One that has changed meanwhile waits again."""
    connection.execute(
        text(
            """
            DELETE FROM unsent_texts u USING unnest(CAST(:tasks AS uuid[]), CAST(:changes AS bigint[]))
                AS sent (task_id, change)
            WHERE u.owner_id = :owner AND u.task_id = sent.task_id AND u.change = sent.change
            """
        ),
        {"owner": owner, "tasks": list(sent), "changes": list(sent.values())},
    )
