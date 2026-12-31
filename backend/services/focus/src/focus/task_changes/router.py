from collections.abc import Iterable
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Request, Response

from focus.core.auth import Account, bearer_account
from focus.core.http import ErrorDetail
from focus.task_changes.schemas import TaskChangesResult, task_changes_model
from focus.task_changes.service import apply_changes
from focus.task_changes.synced_table import SyncedTable
from focus.task_changes.task_texts import KeepChangedTexts


def task_changes_router(
    tables: Iterable[SyncedTable], keep_changed_texts: KeepChangedTexts
) -> APIRouter:
    """The router of `POST /task-changes` for the tables of the registry."""
    registry = {table.name: table for table in tables}
    TaskChanges: Any = task_changes_model(registry.values())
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
        outcomes = apply_changes(
            request.app.state.database,
            account.id,
            changes.operations,
            registry,
            keep_changed_texts,
        )
        return TaskChangesResult(outcomes=outcomes)

    return router
