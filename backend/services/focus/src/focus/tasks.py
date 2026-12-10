from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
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


Operation = Annotated[PutTask | PutOccurrence, Field(discriminator="table")]


class TaskChanges(ClosedModel):
    """One transaction of the client's upload queue."""

    operations: Annotated[list[Operation], Field(min_length=1, max_length=100)]


class Outcome(BaseModel):
    id: UUID
    status: Literal["applied", "rejected"]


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
        status = connection.execute(
            text(
                "SELECT status FROM task_operations WHERE owner_id = :owner AND id = :id"
            ),
            key,
        ).scalar_one()
        return Outcome(id=operation.id, status=status)
    statement = CREATE_TASK if isinstance(operation, PutTask) else CREATE_OCCURRENCE
    params = {"owner": owner, "row_id": operation.row_id, **operation.data.model_dump()}
    try:
        with connection.begin_nested():
            created = connection.execute(statement, params).first()
    except IntegrityError:
        created = None
    status = "applied" if created else "rejected"
    connection.execute(
        text(
            "UPDATE task_operations SET status = :status WHERE owner_id = :owner AND id = :id"
        ),
        {**key, "status": status},
    )
    return Outcome(id=operation.id, status=status)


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
