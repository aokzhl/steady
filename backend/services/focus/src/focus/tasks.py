from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import (
    BaseModel,
    ConfigDict,
    Discriminator,
    Field,
    StringConstraints,
    Tag,
    TypeAdapter,
)
from sqlalchemy import Connection, Engine, text
from sqlalchemy.exc import IntegrityError

from focus.auth import Account, ErrorDetail, bearer_account

router = APIRouter()


class ClosedModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TaskFields(ClosedModel):
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ]


class OccurrenceFields(ClosedModel):
    task_id: UUID
    scheduled_on: date
    completed: bool = False


class PutTask(ClosedModel):
    id: UUID = Field(description="Client UUID of the operation, the idempotency key.")
    table: Literal["tasks"]
    op: Literal["put"]
    row_id: UUID
    data: TaskFields


class PutOccurrence(ClosedModel):
    id: UUID = Field(description="Client UUID of the operation, the idempotency key.")
    table: Literal["task_occurrences"]
    op: Literal["put"]
    row_id: UUID
    data: OccurrenceFields


class TitleRevision(ClosedModel):
    title: Annotated[int, Field(gt=0)]


class CompletionChange(ClosedModel):
    completed: bool


class CompletionRevision(ClosedModel):
    completed: Annotated[int, Field(gt=0)]


class PatchTask(ClosedModel):
    id: UUID = Field(description="Client UUID of the operation, the idempotency key.")
    table: Literal["tasks"]
    op: Literal["patch"]
    row_id: UUID
    data: TaskFields
    expected: TitleRevision = Field(
        description="Revisions of the changed fields that the change was made on."
    )


class PatchOccurrence(ClosedModel):
    id: UUID = Field(description="Client UUID of the operation, the idempotency key.")
    table: Literal["task_occurrences"]
    op: Literal["patch"]
    row_id: UUID
    data: CompletionChange
    expected: CompletionRevision = Field(
        description="Revisions of the changed fields that the change was made on."
    )


def operation_kind(value: object) -> str | None:
    if isinstance(value, dict):
        return f"{value.get('table')} {value.get('op')}"
    return f"{getattr(value, 'table', None)} {getattr(value, 'op', None)}"


# The table and the kind of change together select the operation model.
Operation = Annotated[
    Annotated[PutTask, Tag("tasks put")]
    | Annotated[PatchTask, Tag("tasks patch")]
    | Annotated[PutOccurrence, Tag("task_occurrences put")]
    | Annotated[PatchOccurrence, Tag("task_occurrences patch")],
    Discriminator(operation_kind),
]


class TaskChanges(ClosedModel):
    """One transaction of the client's upload queue."""

    operations: Annotated[list[Operation], Field(min_length=1, max_length=100)]


Revisions = Annotated[
    dict[str, int],
    Field(description="Revision of each changed field, keyed by the field name."),
]


class Applied(BaseModel):
    id: UUID
    status: Literal["applied"]
    revisions: Revisions


class Rejected(BaseModel):
    """Final refusal: a missing row, a row of another account or invalid data."""

    id: UUID
    status: Literal["rejected"]


class Conflict(BaseModel):
    """A changed field moved on since the expected revision; nothing was applied."""

    id: UUID
    status: Literal["conflict"]
    confirmed: dict[str, str | bool] = Field(
        description="Confirmed values of the changed fields."
    )
    revisions: Revisions


Outcome = Annotated[Applied | Rejected | Conflict, Field(discriminator="status")]
outcome_adapter: TypeAdapter[Applied | Rejected | Conflict] = TypeAdapter(Outcome)


class TaskChangesResult(BaseModel):
    outcomes: list[Outcome]


CREATE_TASK = text(
    """INSERT INTO tasks (id, owner_id, title) VALUES (:row_id, :owner, :title)
    ON CONFLICT (id) DO NOTHING RETURNING id"""
)
# A missing task and a task of another account give the same rejection.
CREATE_OCCURRENCE = text(
    """INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on, completed)
    SELECT :row_id, t.id, :owner, :scheduled_on, :completed
    FROM tasks t WHERE t.id = :task_id AND t.owner_id = :owner
    ON CONFLICT (id) DO NOTHING RETURNING id"""
)


# The revision columns of the fields a patch may change, per table.
REVISIONS = {
    "tasks": {"title": "title_revision"},
    "task_occurrences": {"completed": "completed_revision"},
}


def create(
    connection: Connection, owner: UUID, operation: PutTask | PutOccurrence
) -> Outcome:
    statement = CREATE_TASK if isinstance(operation, PutTask) else CREATE_OCCURRENCE
    params = {"owner": owner, "row_id": operation.row_id, **operation.data.model_dump()}
    try:
        with connection.begin_nested():
            created = connection.execute(statement, params).first()
    except IntegrityError:
        created = None
    if created is None:
        return Rejected(id=operation.id, status="rejected")
    fields = REVISIONS[operation.table]
    return Applied(
        id=operation.id, status="applied", revisions=dict.fromkeys(fields, 1)
    )


def change(
    connection: Connection, owner: UUID, operation: PatchTask | PatchOccurrence
) -> Outcome:
    """Apply a patch if every changed field still has the revision it was made on."""
    table, columns = operation.table, REVISIONS[operation.table]
    data, expected = operation.data.model_dump(), operation.expected.model_dump()
    selected = ", ".join(f"{field}, {columns[field]}" for field in data)
    # Locking the row makes concurrent changes of one entity check and write in turn.
    current = (
        connection.execute(
            text(
                f"SELECT version, {selected} FROM {table}"
                " WHERE id = :row_id AND owner_id = :owner FOR UPDATE"
            ),
            {"row_id": operation.row_id, "owner": owner},
        )
        .mappings()
        .first()
    )
    if current is None:
        return Rejected(id=operation.id, status="rejected")
    revisions = {field: current[columns[field]] for field in data}
    if revisions != expected:
        confirmed = {field: current[field] for field in data}
        return Conflict(
            id=operation.id, status="conflict", confirmed=confirmed, revisions=revisions
        )
    version = current["version"] + 1
    assignments = ", ".join(
        f"{field} = :{field}, {columns[field]} = :version" for field in data
    )
    connection.execute(
        text(
            f"UPDATE {table} SET version = :version, {assignments} WHERE id = :row_id"
        ),
        {**data, "version": version, "row_id": operation.row_id},
    )
    return Applied(
        id=operation.id, status="applied", revisions=dict.fromkeys(data, version)
    )


def apply(connection: Connection, owner: UUID, operation: Operation) -> Outcome:
    key = {"owner": owner, "id": operation.id}
    # Claiming the operation first makes a concurrent retry wait for this outcome.
    claimed = connection.execute(
        text(
            """INSERT INTO task_operations (owner_id, id, status)
            VALUES (:owner, :id, 'pending') ON CONFLICT DO NOTHING RETURNING id"""
        ),
        key,
    ).first()
    if claimed is None:
        stored = connection.execute(
            text(
                """SELECT status, result FROM task_operations
                WHERE owner_id = :owner AND id = :id"""
            ),
            key,
        ).one()
        return outcome_adapter.validate_python(
            {"id": operation.id, "status": stored.status, **(stored.result or {})}
        )
    if isinstance(operation, PutTask | PutOccurrence):
        outcome = create(connection, owner, operation)
    else:
        outcome = change(connection, owner, operation)
    connection.execute(
        text(
            """UPDATE task_operations
            SET status = :status, result = CAST(:result AS jsonb)
            WHERE owner_id = :owner AND id = :id"""
        ),
        {
            **key,
            "status": outcome.status,
            "result": outcome.model_dump_json(exclude={"id", "status"}),
        },
    )
    return outcome


@router.post(
    "/task-changes",
    operation_id="applyTaskChanges",
    responses={
        401: {"model": ErrorDetail, "description": "Missing or invalid access token"},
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
    engine: Engine = request.app.state.database
    with engine.begin() as connection:
        outcomes = [
            apply(connection, account.id, operation) for operation in changes.operations
        ]
    return TaskChangesResult(outcomes=outcomes)
