"""Queries to the tables of the feature. The caller opens the transaction and ends it.

Those of the synced tables come from their descriptions in `focus.task_changes.tables`.
"""

from collections.abc import Collection
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, text

from focus.task_changes.synced_table import Group, Row, SyncedTable
from focus.task_changes.task_texts import SUBTASKS


def claim_operation(connection: Connection, owner: UUID, id: UUID) -> bool:
    """Whether the operation is new. Another transaction with it waits here for the end of this one."""
    claimed = connection.execute(
        text(
            """INSERT INTO task_operations (owner_id, id, status)
            VALUES (:owner, :id, 'pending') ON CONFLICT DO NOTHING RETURNING id"""
        ),
        {"owner": owner, "id": id},
    )
    return claimed.first() is not None


def outcome_of(
    connection: Connection, owner: UUID, id: UUID
) -> tuple[str, dict[str, Any] | None]:
    """The status and the rest of the outcome of an operation that was claimed before."""
    stored = connection.execute(
        text(
            "SELECT status, result FROM task_operations WHERE owner_id = :owner AND id = :id"
        ),
        {"owner": owner, "id": id},
    ).one()
    return stored.status, stored.result


def keep_outcome(
    connection: Connection, owner: UUID, id: UUID, status: str, result: str
) -> None:
    connection.execute(
        text(
            """UPDATE task_operations SET status = :status, result = CAST(:result AS jsonb)
            WHERE owner_id = :owner AND id = :id"""
        ),
        {"owner": owner, "id": id, "status": status, "result": result},
    )


def refers_to_own_row(
    connection: Connection,
    owner: UUID,
    table: SyncedTable,
    column: str,
    values: Row,
) -> bool:
    """Whether the row that `column` names is of the account, and is one that the table takes there."""
    shared, deletion = table.of_same.get(column), table.undeleted.get(column)
    condition = f" AND {shared} = :{shared}" if shared else ""
    if deletion:
        # The lock makes a deletion of the row that runs meanwhile finish first.
        condition += f" AND {deletion} IS NULL FOR SHARE"
    found = connection.execute(
        text(
            f"SELECT 1 FROM {table.references[column]} WHERE id = :id AND owner_id = :owner"
            + condition
        ),
        {
            "id": values[column],
            "owner": owner,
            **({shared: values[shared]} if shared else {}),
        },
    )
    return found.first() is not None


def agrees(connection: Connection, condition: str, row: Row) -> bool:
    """Whether `condition` holds, the `agrees` of a table or of a group, with the values of `row` in it."""
    return connection.execute(text(f"SELECT {condition}"), row).scalar_one()


def add_row(
    connection: Connection,
    owner: UUID,
    table: SyncedTable,
    row_id: UUID,
    values: Row,
) -> bool:
    """False when the id is taken, by a row of any account."""
    created = connection.execute(
        text(
            f"INSERT INTO {table.name} (id, owner_id, {', '.join(values)})"
            f" VALUES (:row_id, :owner, {', '.join(':' + name for name in values)})"
            " ON CONFLICT (id) DO NOTHING RETURNING id"
        ),
        {"row_id": row_id, "owner": owner, **values},
    )
    return created.first() is not None


def lock_row(
    connection: Connection, owner: UUID | None, table: SyncedTable, row_id: UUID
) -> Row | None:
    """The row with its `owner_id` and revisions. Without `owner` it may be of any account: the caller checks it.

    The lock makes concurrent changes of one entity check and write in turn.
    """
    columns = [column.name for column in table.columns]
    columns += [group.revision for group in table.groups]
    columns += ["version"] if table.groups else []
    found = connection.execute(
        text(
            f"SELECT owner_id, {', '.join(columns)} FROM {table.name}"
            f" WHERE id = :row_id {'AND owner_id = :owner' if owner else ''}"
            " FOR UPDATE"
        ),
        {"row_id": row_id, **({"owner": owner} if owner else {})},
    ).first()
    return None if found is None else found._asdict()


def change_row(
    connection: Connection,
    table: SyncedTable,
    row_id: UUID,
    values: Row,
    groups: Collection[Group],
    version: int,
) -> None:
    """`version` becomes the revision of `groups` too. The caller has locked the row and checked its owner."""
    assignments = [f"{name} = :{name}" for name in values]
    assignments += [f"{group.revision} = :version" for group in groups]
    connection.execute(
        text(
            f"UPDATE {table.name} SET version = :version, {', '.join(assignments)}"
            " WHERE id = :row_id"
        ),
        {"row_id": row_id, "version": version, **values},
    )


def delete_row(connection: Connection, table: SyncedTable, row_id: UUID) -> None:
    """The caller has locked the row and checked its owner."""
    connection.execute(
        text(f"DELETE FROM {table.name} WHERE id = :row_id"), {"row_id": row_id}
    )


def subtasks(connection: Connection, owner: UUID, task: UUID) -> Collection[UUID]:
    """All of them only if the caller has locked the row of the task: without it one may be added meanwhile."""
    return connection.scalars(text(SUBTASKS), {"owner": owner, "tasks": [task]}).all()
