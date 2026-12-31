"""The request and the answer of `POST /task-changes`; the operations come from the registry."""

from collections.abc import Iterable
from functools import reduce
from operator import or_
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Discriminator,
    Field,
    Tag,
    TypeAdapter,
    create_model,
)

from focus.task_changes.synced_table import SyncedTable


class ClosedModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


Revisions = Annotated[
    dict[str, int],
    Field(description="Revision of each changed group of fields, keyed by its name."),
]
Value = bool | int | str | None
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


def task_changes_model(tables: Iterable[SyncedTable]) -> Any:
    """The body of the request for the tables of the registry."""
    variants = [
        Annotated[model, Tag(f"{table.name} {op}")]  # ty: ignore[invalid-type-form]
        for table in tables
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

    return TaskChanges
