"""Which tasks the Assistant has to hear of: a row in `unsent_texts` for each.

Only accounts whose consent the Assistant has are in `text_indexes`. A change of a text leaves its row in its own
transaction, whether or not the Assistant is there. An account that has never been in `text_indexes` leaves no
rows, so where the Assistant has not been there are none at all.
"""

from collections.abc import Collection
from uuid import UUID

from sqlalchemy import Connection

from focus.assistant_texts import repository


def keep_changed_texts(
    connection: Connection, owner: UUID, tasks: Collection[UUID]
) -> None:
    """What `focus.task_changes` calls with the tasks whose texts an upload changes."""
    # First the lock: whether the account has an index must not change before the end of the upload.
    repository.keep_new_index_out(connection, owner)
    repository.mark_tasks(connection, owner, tasks)
