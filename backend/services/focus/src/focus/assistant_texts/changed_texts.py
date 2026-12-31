"""Which tasks the Assistant has to hear of: a row in `unsent_texts` for each.

Only accounts whose consent the Assistant has are in `text_indexes`. A change of a text leaves its row in its own
transaction, whether or not the Assistant is there. An account that has never been in `text_indexes` leaves no
rows, so where the Assistant has not been there are none at all.
"""

from collections.abc import Collection
from uuid import UUID

from sqlalchemy import Connection, text

from focus.task_changes.task_texts import SUBTASKS

# The two locks of an account. The first keeps a consent that has just been heard of apart from the changes of
# that moment: a change either finds the index, or is over before all tasks are taken for it. The second lets the
# texts be read by one process at a time, so that what is read later has a greater number.
TAKING, READING = 341, 342


def keep_changed_texts(
    connection: Connection, owner: UUID, tasks: Collection[UUID]
) -> None:
    """What `focus.task_changes` calls with the tasks whose texts an upload changes."""
    connection.execute(
        text("SELECT pg_advisory_xact_lock_shared(:lock, hashtext(:owner))"),
        {"lock": TAKING, "owner": str(owner)},
    )
    # The subtasks of a deleted or restored task go or come back with it.
    connection.execute(
        text(
            f"""
            INSERT INTO unsent_texts (owner_id, task_id, change)
            SELECT owner_id, task_id, nextval('text_changes')
            FROM text_indexes, LATERAL (
                SELECT unnest(CAST(:tasks AS uuid[])) AS task_id
                UNION {SUBTASKS}
                ORDER BY task_id
            ) AS changed
            WHERE owner_id = :owner
            ON CONFLICT (owner_id, task_id) DO UPDATE SET change = nextval('text_changes')
            """
        ),
        {"owner": owner, "tasks": list(tasks)},
    )
