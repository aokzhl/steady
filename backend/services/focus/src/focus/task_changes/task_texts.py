"""The titles and the notes of the tasks, for the feature that hands them to the Assistant.

What it needs to know of `tasks` is here, so that no other feature names the table. The subqueries take the
account as `:owner` and become a part of its statement, which so sees the tasks and its own rows at one moment.
"""

from collections.abc import Callable, Collection
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, text

from focus.task_changes.tables.tasks import OF_TEXT

KeepChangedTexts = Callable[[Connection, UUID, Collection[UUID]], None]
"""Takes the tasks of an account whose texts an upload changes, inside its transaction. It is called after all
operations, so that no other row is waited for while the locks it takes are held; never without tasks."""

SUBTASKS = "SELECT id FROM tasks WHERE owner_id = :owner AND parent_id = ANY(:tasks)"
"""The `id` of the subtasks of `:tasks`."""

KEPT_TASKS = (
    "SELECT owner_id, id FROM tasks WHERE owner_id = :owner AND deleted_at IS NULL"
)
"""The `owner_id` and the `id` of the tasks that are not deleted themselves."""

# A subtask of a deleted task is deleted with it, though its own row does not say so.
TEXTS = """
    SELECT t.id, t.title, t.note FROM tasks t WHERE t.owner_id = :owner AND t.deleted_at IS NULL
        AND NOT EXISTS (SELECT FROM tasks p WHERE p.id = t.parent_id AND p.deleted_at IS NOT NULL)
"""
"""The `id`, the `title` and the `note` of the tasks that are there for the user."""


def texts_changed_by(
    operation: Any, connection: Connection, owner: UUID
) -> Collection[UUID]:
    """The tasks whose texts the operation changes. Asked before it: a deletion takes the subtasks along."""
    if operation.table != "tasks":
        return ()
    if operation.op == "patch" and not OF_TEXT & operation.data.model_fields_set:
        return ()
    if operation.op != "delete":
        return (operation.row_id,)
    subtasks = connection.execute(
        text(SUBTASKS), {"owner": owner, "tasks": [operation.row_id]}
    ).scalars()
    return (operation.row_id, *subtasks)
