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

from focus.auth import Account, ErrorDetail, bearer_account
from focus.task_tables import TASK_TABLES, SyncedTable


class ClosedModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


Revisions = Annotated[
    dict[str, int],
    Field(description="Revision of each changed group of fields, keyed by its name."),
]
Value = bool | int | str | None


class Applied(BaseModel):
    id: UUID
    status: Literal["applied"]
    revisions: Revisions


class Rejected(BaseModel):
    """Final refusal of one operation; the others of the transaction still apply."""

    id: UUID
    status: Literal["rejected"]
    reason: Literal["refused", "invalid"] = Field(
        description="`refused`: a missing row or reference, a row of another account, an id "
        "taken by other data or an operation the table does not allow. `invalid`: the "
        "values of this operation make no sense together."
    )


class Conflict(BaseModel):
    """A changed group moved on since the expected revision; nothing was applied."""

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
        op = Op(operation.id, table, operation.row_id)
        if operation.op == "put":
            return self.put(op, operation.data)
        if not table.groups:
            # An insert-only table takes no change of its rows.
            return op.rejected("invalid")
        if operation.op == "patch":
            data = operation.data
            changed = {name: getattr(data, name) for name in data.model_fields_set}
            return self.patch(op, changed, operation.expected.model_dump())
        if table.delete:
            return self.delete(op)
        return op.rejected("refused")

    def put(self, op: "Op", data: BaseModel) -> Applied | Rejected | Conflict:
        table, sent = op.table, data.model_fields_set
        row = {
            column.name: getattr(data, column.name)
            for column in table.columns
            if column.server is None or column.name in sent
        }
        for column in table.columns:
            if column.server and column.name not in sent:
                row[column.name] = column.server(row, self.now)
        if not all(group.valid(row) for group in table.groups):
            return op.rejected("invalid")
        # A missing row and a row of another account give the same refusal.
        for name, target in table.references.items():
            if (
                row[name] is not None
                and not self.run(
                    f"SELECT 1 FROM {target} WHERE id = :id AND owner_id = :owner",
                    id=row[name],
                ).first()
            ):
                return op.rejected("refused")
        try:
            with self.connection.begin_nested():
                created = self.run(
                    f"INSERT INTO {table.name} (id, owner_id, {', '.join(row)})"
                    f" VALUES (:row_id, :owner, {', '.join(':' + name for name in row)})"
                    " ON CONFLICT (id) DO NOTHING RETURNING id",
                    row_id=op.row_id,
                    **row,
                ).first()
        except IntegrityError:
            return op.rejected("invalid")
        if created:
            return op.applied({group.name: 1 for group in table.groups})
        existing = self.select(op, owned=False)
        if existing is None or existing["owner_id"] != self.owner:
            return op.rejected("refused")
        if table.merge:
            changed = {
                name: row[name]
                for group in table.groups
                for name in group.columns
                if name in sent
            }
            created_at = {group.name: 1 for group in table.groups}
            return self.patch(op, changed, created_at)
        # A repeated creation with a new operation id changes nothing; other data is refused.
        compared = [
            name for name in row if name in sent or not table.column(name).server
        ]
        if any(existing[name] != row[name] for name in compared):
            return op.rejected("refused")
        return op.applied(
            {group.name: existing[group.revision] for group in table.groups}
        )

    def select(self, op: "Op", owned: bool = True):
        table = op.table
        columns = [column.name for column in table.columns]
        columns += [group.revision for group in table.groups]
        # Locking the row makes concurrent changes of one entity check and write in turn.
        return (
            self.run(
                f"SELECT owner_id, version, {', '.join(columns)} FROM {table.name}"
                f" WHERE id = :row_id {'AND owner_id = :owner' if owned else ''}"
                " FOR UPDATE",
                row_id=op.row_id,
            )
            .mappings()
            .first()
        )

    def patch(
        self, op: "Op", changed: Mapping[str, Any], expected: Mapping[str, int | None]
    ) -> Applied | Rejected | Conflict:
        """Applies a change if every changed group still has the revision it was made on."""
        table = op.table
        groups = [group for group in table.groups if set(changed) & set(group.columns)]
        if not groups or any(expected.get(group.name) is None for group in groups):
            return op.rejected("invalid")
        current = self.select(op)
        if current is None:
            return op.rejected("refused")
        revisions = {group.name: current[group.revision] for group in groups}
        if any(revision != expected[name] for name, revision in revisions.items()):
            # A server value the operation did not send stays out of the answer, as earlier
            # clients read only the values they change.
            confirmed = {
                name: json_value(current[name])
                for group in groups
                for name in group.columns
                if name in changed or not table.column(name).server
            }
            return Conflict(
                id=op.id, status="conflict", confirmed=confirmed, revisions=revisions
            )
        row = {name: current[name] for group in groups for name in group.columns}
        row.update(changed)
        for group in groups:
            for name in group.columns:
                server = table.column(name).server
                if server and name not in changed:
                    row[name] = server(row, self.now)
        if not all(group.valid(row) for group in groups):
            return op.rejected("invalid")
        version = current["version"] + 1
        assignments = [f"{name} = :{name}" for name in row]
        assignments += [f"{group.revision} = :version" for group in groups]
        self.run(
            f"UPDATE {table.name} SET version = :version, {', '.join(assignments)}"
            " WHERE id = :row_id",
            row_id=op.row_id,
            version=version,
            **row,
        )
        return op.applied({group.name: version for group in groups})

    def delete(self, op: "Op") -> Applied:
        # A missing row, or one of another account, is as deleted as a deleted one.
        self.run(
            f"DELETE FROM {op.table.name} WHERE id = :row_id AND owner_id = :owner",
            row_id=op.row_id,
        )
        return op.applied({})


@dataclass(frozen=True)
class Op:
    """The operation being applied: its id, table and row."""

    id: UUID
    table: SyncedTable
    row_id: UUID

    def applied(self, revisions: dict[str, int]) -> Applied:
        return Applied(id=self.id, status="applied", revisions=revisions)

    def rejected(self, reason: Literal["refused", "invalid"]) -> Rejected:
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
            outcomes = [
                apply_once(changing, registry[operation.table], operation)
                for operation in changes.operations
            ]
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
