"""`POST /task-changes`: one engine applies changes of every table in the registry."""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import Connection, Engine
from sqlalchemy.exc import IntegrityError

from focus.task_changes import repository
from focus.task_changes.schemas import (
    Applied,
    Conflict,
    Reason,
    Rejected,
    Value,
    outcome_adapter,
)
from focus.task_changes.synced_table import Group, Row, SyncedTable
from focus.task_changes.tables.tasks import OF_TEXT
from focus.task_changes.task_texts import KeepChangedTexts

FOREIGN_KEY_VIOLATION = "23503"


def json_value(value: Any) -> Value:
    """A confirmed value as JSON; a moment in the text PowerSync gives clients."""
    if isinstance(value, datetime):
        return value.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    if isinstance(value, date | UUID):
        return str(value)
    return value


class AccountChanges:
    """Applies the operations of one account inside the transaction of an upload."""

    def __init__(self, connection: Connection, owner: UUID, now: datetime):
        self.connection, self.owner, self.now = connection, owner, now
        self.changed_texts: set[UUID] = set()
        """The tasks whose texts the upload changes."""

    def apply(
        self, table: SyncedTable, operation: Any
    ) -> Applied | Rejected | Conflict:
        target = Target(operation.id, table, operation.row_id)
        if operation.op == "put":
            return self.put(target, operation.data)
        if operation.op == "delete" and table.delete:
            return self.delete(target)
        if not table.groups:
            # The rows of such a table are never changed.
            return target.rejected("invalid")
        if operation.op == "patch":
            data = operation.data
            changed = {name: getattr(data, name) for name in data.model_fields_set}
            return self.patch(target, changed, operation.expected.model_dump())
        return target.rejected("refused")

    def fill_server_values(
        self,
        table: SyncedTable,
        row: dict[str, Any],
        names: Iterable[str],
        sent: Iterable[str],
    ) -> None:
        """Sets the columns among `names` that Focus computes and the operation did not send."""
        for name in names:
            if not table.known_to(name, sent):
                row[name] = table.column(name).server(row, self.now)  # ty: ignore[not-callable]

    def refers_to_own(self, table: SyncedTable, values: Mapping[str, Any]) -> bool:
        """Whether every row `values` refer to is of the account. A missing row, a row of another
        account, a deleted one and one of another task, where that matters, give the same refusal."""
        return all(
            repository.refers_to_own_row(
                self.connection, self.owner, table, column, values
            )
            for column in table.references
            if values.get(column) is not None
        )

    def agrees(self, row: Mapping[str, Any], *checks: SyncedTable | Group) -> bool:
        """Whether the values of `row` go with the rows it refers to, by the SQL of `checks`."""
        return all(
            repository.agrees(self.connection, check.agrees, row)
            for check in checks
            if check.agrees
        )

    def put(self, target: "Target", data: BaseModel) -> Applied | Rejected | Conflict:
        table, sent = target.table, data.model_fields_set
        row = {
            column.name: getattr(data, column.name)
            for column in table.columns
            if table.known_to(column.name, sent)
        }
        self.fill_server_values(table, row, [c.name for c in table.columns], sent)
        if not all(check.valid(row) for check in (table, *table.groups)):
            return target.rejected("invalid")
        owned = {**row, "owner_id": self.owner}
        only_id = table.row_id(owned) if table.row_id else None
        if only_id is not None and target.row_id != only_id:
            return target.rejected("invalid")
        if not self.refers_to_own(table, row):
            return target.rejected("refused")
        if not self.agrees(row, table):
            return target.rejected("invalid")
        computed = table.computed(row)
        stored = {**row, **(computed or {})}
        try:
            with self.connection.begin_nested():
                created = repository.add_row(
                    self.connection, self.owner, table, target.row_id, stored
                )
        except IntegrityError as error:
            # A row it refers to was deleted after the check above: it is a missing one.
            missing = getattr(error.orig, "sqlstate", None) == FOREIGN_KEY_VIOLATION
            return target.rejected("refused" if missing else "invalid")
        if created and computed is None:
            return target.applied({group.name: 1 for group in table.groups})
        existing = repository.lock_row(self.connection, None, table, target.row_id)
        if existing is None or existing["owner_id"] != self.owner:
            return target.rejected("refused")
        if computed is not None:
            return self.change_computed(target, row, computed, existing, sent)
        # A repeated creation with a new operation id changes nothing; other data is refused.
        compared = [name for name in row if table.known_to(name, sent)]
        if any(existing[name] != row[name] for name in compared):
            return target.rejected("refused")
        return target.applied(
            {group.name: existing[group.revision] for group in table.groups}
        )

    def change_computed(
        self, target: "Target", row: Row, computed: Row, existing: Row, sent: set[str]
    ) -> Applied | Rejected | Conflict:
        """Applies the groups a `put` gives other values than the computed ones, as a change of these.
        A group that already has the values of the `put` stays as it is."""
        table = target.table
        revisions = {group.name: existing[group.revision] for group in table.groups}
        changed = {
            name: row[name]
            for group in table.groups
            if not group.same(row, computed) and not group.same(row, existing)
            for name in group.columns
            if table.known_to(name, sent)
        }
        if not changed:
            return target.applied(revisions)
        answer = self.patch(target, changed, dict.fromkeys(revisions, 1))
        if isinstance(answer, Applied):
            return target.applied({**revisions, **answer.revisions})
        return answer

    def patch(
        self,
        target: "Target",
        changed: Mapping[str, Any],
        expected: Mapping[str, int | None],
    ) -> Applied | Rejected | Conflict:
        """Applies a change if every changed group still has the revision it was made on and goes with the
        rows it refers to."""
        table = target.table
        groups = [group for group in table.groups if set(changed) & set(group.columns)]
        if not groups or any(expected.get(group.name) is None for group in groups):
            return target.rejected("invalid")
        current = repository.lock_row(self.connection, self.owner, table, target.row_id)
        if current is None or not self.refers_to_own(table, changed):
            return target.rejected("refused")
        revisions = {group.name: current[group.revision] for group in groups}
        row = {name: current[name] for group in groups for name in group.columns}
        row.update(changed)
        self.fill_server_values(table, row, list(row), changed)
        whole = {**current, **row}
        moved_on = any(
            revision != expected[name] for name, revision in revisions.items()
        )
        if not moved_on and not all(check.valid(whole) for check in (table, *groups)):
            return target.rejected("invalid")
        if moved_on or not self.agrees(whole, *groups):
            # A server value the operation did not send stays out of the answer, as earlier
            # clients read only the values they change.
            confirmed = {
                name: json_value(current[name])
                for group in groups
                for name in group.columns
                if table.known_to(name, changed)
            }
            return Conflict(
                id=target.id,
                status="conflict",
                confirmed=confirmed,
                revisions=revisions,
            )
        version = current["version"] + 1
        repository.change_row(
            self.connection, table, target.row_id, row, groups, version
        )
        return target.applied({group.name: version for group in groups})

    def delete(self, target: "Target") -> Applied | Rejected:
        """Deletes a row of the account whatever its revisions; a missing one is deleted already.

        Unlike a change, it is not checked against what the client saw (ADR-0012, 22 December
        2026): undoing a creation leaves nothing of the row, later changes included.
        """
        existing = repository.lock_row(
            self.connection, None, target.table, target.row_id
        )
        if existing is None:
            return target.applied({})
        if existing["owner_id"] != self.owner:
            return target.rejected("refused")
        if target.table.name == "tasks":
            # The database deletes the subtasks along. They are read under the lock of the task, which
            # lets no other upload add one: a subtask added before the lock is among them.
            self.changed_texts.update(
                repository.subtasks(self.connection, self.owner, target.row_id)
            )
        try:
            with self.connection.begin_nested():
                repository.delete_row(self.connection, target.table, target.row_id)
        except IntegrityError:
            # Rows that must outlive this one still refer to it.
            return target.rejected("refused")
        return target.applied({})


@dataclass(frozen=True)
class Target:
    """The row an operation changes, with the id of the operation."""

    id: UUID
    table: SyncedTable
    row_id: UUID

    def applied(self, revisions: dict[str, int]) -> Applied:
        return Applied(id=self.id, status="applied", revisions=revisions)

    def rejected(self, reason: Reason) -> Rejected:
        return Rejected(id=self.id, status="rejected", reason=reason)


def apply_changes(
    database: Engine,
    owner: UUID,
    operations: Iterable[Any],
    registry: Mapping[str, SyncedTable],
    keep_changed_texts: KeepChangedTexts,
) -> list[Applied | Rejected | Conflict]:
    """Applies the operations of one upload in one transaction, together with the marks of changed texts."""
    with database.begin() as connection:
        changing = AccountChanges(connection, owner, datetime.now(UTC))
        outcomes = []
        for operation in operations:
            if changes_text(operation):
                changing.changed_texts.add(operation.row_id)
            outcomes.append(apply_once(changing, registry[operation.table], operation))
        if changing.changed_texts:
            keep_changed_texts(connection, owner, changing.changed_texts)
    return outcomes


def changes_text(operation: Any) -> bool:
    """Whether the operation changes the text of the task it names."""
    if operation.table != "tasks":
        return False
    return operation.op != "patch" or bool(OF_TEXT & operation.data.model_fields_set)


def apply_once(
    changing: AccountChanges, table: SyncedTable, operation: Any
) -> Applied | Rejected | Conflict:
    """Applies an operation once; a retry with the same id returns the stored outcome."""
    connection, owner = changing.connection, changing.owner
    # Claiming the operation first makes a concurrent retry wait for this outcome.
    if not repository.claim_operation(connection, owner, operation.id):
        status, result = repository.outcome_of(connection, owner, operation.id)
        return outcome_adapter.validate_python(
            {"id": operation.id, "status": status, **(result or {})}
        )
    outcome = changing.apply(table, operation)
    repository.keep_outcome(
        connection,
        owner,
        operation.id,
        outcome.status,
        outcome.model_dump_json(exclude={"id", "status"}),
    )
    return outcome
