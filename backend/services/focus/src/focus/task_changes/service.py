"""`POST /task-changes`: one engine applies changes of every table in the registry."""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime
from functools import reduce
from operator import or_
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import (
    BaseModel,
    ConfigDict,
    Discriminator,
    Field,
    Tag,
    TypeAdapter,
    create_model,
)
from sqlalchemy import Connection, Engine, text
from sqlalchemy.exc import IntegrityError

from focus.assistant_texts.sender import ChangedTexts
from focus.core.auth import Account, ErrorDetail, bearer_account
from focus.task_changes.tables.tasks import TASK_TABLES, Group, Row, SyncedTable


class ClosedModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


Revisions = Annotated[
    dict[str, int],
    Field(description="Revision of each changed group of fields, keyed by its name."),
]
Value = bool | int | str | None
FOREIGN_KEY_VIOLATION = "23503"
Reason = Literal["refused", "invalid"]


class Applied(BaseModel):
    id: UUID
    status: Literal["applied"]
    revisions: Revisions


class Rejected(BaseModel):
    """Final refusal of one operation; the others of the transaction still apply."""

    id: UUID
    status: Literal["rejected"]
    reason: Reason = Field(
        description="`refused`: a missing row or reference, a row of another account, an id "
        "taken by other data, a deletion of a row that others refer to or an operation the "
        "table does not allow. `invalid`: the values of this operation make no sense together."
    )


class Conflict(BaseModel):
    """A changed group moved on since the expected revision, or does not go with another row that did;
    nothing was applied."""

    id: UUID
    status: Literal["conflict"]
    confirmed: dict[str, Value] = Field(
        description="Confirmed values of the fields of the changed groups."
    )
    revisions: Revisions


Outcome = Annotated[Applied | Rejected | Conflict, Field(discriminator="status")]
outcome_adapter: TypeAdapter[Applied | Rejected | Conflict] = TypeAdapter(Outcome)


class TaskChangesResult(BaseModel):
    outcomes: list[Outcome]


def model_name(table: SyncedTable, suffix: str) -> str:
    return "".join(part.title() for part in table.name.split("_")) + suffix


def operation_models(table: SyncedTable) -> dict[str, type[BaseModel]]:
    """The `put`, `patch` and `delete` models of one table, built from its description."""
    operation_id = (UUID, Field(description="Client UUID of the operation."))

    def operation(op: str, **fields: Any) -> type[BaseModel]:
        return create_model(
            model_name(table, op.title()),
            __base__=ClosedModel,
            id=operation_id,
            table=(Literal[table.name], ...),  # ty: ignore[invalid-type-form]
            op=(Literal[op], ...),  # ty: ignore[invalid-type-form]
            row_id=(UUID, ...),
            **fields,
        )

    def model(suffix: str, fields: dict[str, Any]) -> type[BaseModel]:
        return create_model(model_name(table, suffix), __base__=ClosedModel, **fields)

    put_data = model(
        "PutData",
        {column.name: (column.type, column.default) for column in table.columns},
    )
    if table.groups:
        # A change names only the fields it changes; a field sent as null clears it.
        patch_data = model(
            "PatchData",
            {
                name: (table.column(name).type, None)
                for group in table.groups
                for name in group.columns
            },
        )
        expected: Any = model(
            "Expected",
            {group.name: (Annotated[int, Field(gt=0)], None) for group in table.groups},
        )
    else:
        patch_data, expected = dict[str, Any], dict[str, int] | None
    return {
        "put": operation("put", data=(put_data, ...)),
        "patch": operation(
            "patch",
            data=(patch_data, ...),
            expected=(
                expected,
                Field(
                    description="Revision of each changed group the change was made on."
                ),
            ),
        ),
        "delete": operation("delete"),
    }


def operation_kind(value: object) -> str | None:
    if isinstance(value, dict):
        return f"{value.get('table')} {value.get('op')}"
    return f"{getattr(value, 'table', None)} {getattr(value, 'op', None)}"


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

    def run(self, sql: str, **params: Any):
        return self.connection.execute(text(sql), {"owner": self.owner, **params})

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

        def condition(name: str) -> str:
            shared, deletion = table.of_same.get(name), table.undeleted.get(name)
            same = f" AND {shared} = :{shared}" if shared else ""
            # The lock makes a deletion of the row that runs meanwhile finish first.
            return same + (f" AND {deletion} IS NULL FOR SHARE" if deletion else "")

        return all(
            self.run(
                f"SELECT 1 FROM {referenced} WHERE id = :id AND owner_id = :owner"
                + condition(name),
                **{column: values[column] for column in table.of_same.values()},
                id=values[name],
            ).first()
            for name, referenced in table.references.items()
            if values.get(name) is not None
        )

    def agrees(self, row: Mapping[str, Any], *checks: SyncedTable | Group) -> bool:
        """Whether the values of `row` go with the rows it refers to, by the SQL of `checks`."""
        return all(
            self.run(f"SELECT {check.agrees}", **row).scalar_one()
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
                created = self.run(
                    f"INSERT INTO {table.name} (id, owner_id, {', '.join(stored)})"
                    f" VALUES (:row_id, :owner, {', '.join(':' + name for name in stored)})"
                    " ON CONFLICT (id) DO NOTHING RETURNING id",
                    row_id=target.row_id,
                    **stored,
                ).first()
        except IntegrityError as error:
            # A row it refers to was deleted after the check above: it is a missing one.
            missing = getattr(error.orig, "sqlstate", None) == FOREIGN_KEY_VIOLATION
            return target.rejected("refused" if missing else "invalid")
        if created and computed is None:
            return target.applied({group.name: 1 for group in table.groups})
        existing = self.select(target, owned=False)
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

    def select(self, target: "Target", owned: bool = True):
        table = target.table
        columns = [column.name for column in table.columns]
        columns += [group.revision for group in table.groups]
        columns += ["version"] if table.groups else []
        # Locking the row makes concurrent changes of one entity check and write in turn.
        return (
            self.run(
                f"SELECT owner_id, {', '.join(columns)} FROM {table.name}"
                f" WHERE id = :row_id {'AND owner_id = :owner' if owned else ''}"
                " FOR UPDATE",
                row_id=target.row_id,
            )
            .mappings()
            .first()
        )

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
        current = self.select(target)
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
        assignments = [f"{name} = :{name}" for name in row]
        assignments += [f"{group.revision} = :version" for group in groups]
        self.run(
            f"UPDATE {table.name} SET version = :version, {', '.join(assignments)}"
            " WHERE id = :row_id",
            row_id=target.row_id,
            version=version,
            **row,
        )
        return target.applied({group.name: version for group in groups})

    def delete(self, target: "Target") -> Applied | Rejected:
        """Deletes a row of the account whatever its revisions; a missing one is deleted already.

        Unlike a change, it is not checked against what the client saw (ADR-0012, 22 December
        2026): undoing a creation leaves nothing of the row, later changes included.
        """
        existing = self.select(target, owned=False)
        if existing is None:
            return target.applied({})
        if existing["owner_id"] != self.owner:
            return target.rejected("refused")
        try:
            with self.connection.begin_nested():
                self.run(
                    f"DELETE FROM {target.table.name} WHERE id = :row_id",
                    row_id=target.row_id,
                )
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


def task_changes_router(tables: Iterable[SyncedTable] = TASK_TABLES) -> APIRouter:
    """The router of `POST /task-changes` for the tables of the registry."""
    registry = {table.name: table for table in tables}
    variants = [
        Annotated[model, Tag(f"{table.name} {op}")]  # ty: ignore[invalid-type-form]
        for table in registry.values()
        for op, model in operation_models(table).items()
    ]
    # The table and the kind of change together select the operation model, which OpenAPI
    # describes as a union of every table and operation of the registry.
    operation: Any = Annotated[
        reduce(or_, variants),  # ty: ignore[invalid-type-form]
        Discriminator(operation_kind),
    ]

    class TaskChanges(ClosedModel):
        """One transaction of the client's upload queue."""

        operations: Annotated[list[operation], Field(min_length=1, max_length=100)]

    router = APIRouter()

    @router.post(
        "/task-changes",
        operation_id="applyTaskChanges",
        responses={
            401: {
                "model": ErrorDetail,
                "description": "Missing or invalid access token",
            },
            503: {"model": ErrorDetail, "description": "Identity provider unavailable"},
        },
    )
    def apply_task_changes(
        changes: TaskChanges,
        request: Request,
        response: Response,
        account: Annotated[Account, Depends(bearer_account)],
    ) -> TaskChangesResult:
        """Apply one upload transaction atomically; a retried operation returns its first outcome."""
        response.headers["Cache-Control"] = "no-store"
        database: Engine = request.app.state.database
        with database.begin() as connection:
            changing = AccountChanges(connection, account.id, datetime.now(UTC))
            texts = ChangedTexts(connection, account.id)
            outcomes = []
            for operation in changes.operations:
                texts.before(operation)
                table = registry[operation.table]
                outcomes.append(apply_once(changing, table, operation))
            texts.keep()
        return TaskChangesResult(outcomes=outcomes)

    return router


def apply_once(
    changing: AccountChanges, table: SyncedTable, operation: Any
) -> Applied | Rejected | Conflict:
    """Applies an operation once; a retry with the same id returns the stored outcome."""
    key = {"id": operation.id}
    # Claiming the operation first makes a concurrent retry wait for this outcome.
    claimed = changing.run(
        """INSERT INTO task_operations (owner_id, id, status)
        VALUES (:owner, :id, 'pending') ON CONFLICT DO NOTHING RETURNING id""",
        **key,
    ).first()
    if claimed is None:
        stored = changing.run(
            "SELECT status, result FROM task_operations WHERE owner_id = :owner AND id = :id",
            **key,
        ).one()
        return outcome_adapter.validate_python(
            {"id": operation.id, "status": stored.status, **(stored.result or {})}
        )
    outcome = changing.apply(table, operation)
    changing.run(
        """UPDATE task_operations SET status = :status, result = CAST(:result AS jsonb)
        WHERE owner_id = :owner AND id = :id""",
        **key,
        status=outcome.status,
        result=outcome.model_dump_json(exclude={"id", "status"}),
    )
    return outcome
