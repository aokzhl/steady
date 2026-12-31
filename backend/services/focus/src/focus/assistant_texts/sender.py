"""Hands the titles and the notes of the tasks to the Assistant, which searches them by their meaning (ADR-0016).

Only accounts whose consent the Assistant has are in `text_indexes`. A change of a text leaves a row in
`unsent_texts` in its own transaction, whether or not the Assistant is there; `TextSender` sends what the tasks
hold by then. Without the address and the secret in the environment nothing is sent; an account that has never
been in `text_indexes` leaves no rows, so where the Assistant has not been there are none at all.
"""

import json
import logging
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from threading import Event
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener
from uuid import UUID

from sqlalchemy import Connection, Engine, text

from focus.core.auth import NoRedirect

log = logging.getLogger(__name__)

EVERY = 3.0
"""Seconds between looks for consents and texts."""
TIMEOUT = 10.0
BATCH_ROWS = 100
BATCH_CHARACTERS = 1_000_000
"""The Assistant takes eight megabytes at once. A longer batch is cut, but one text always goes."""
OF_TEXT = frozenset({"title", "note", "deleted_at"})

# The two locks of an account. The first keeps a consent that has just been heard of apart from the changes of
# that moment: a change either finds the index, or is over before all tasks are taken for it. The second lets the
# texts be read by one process at a time, so that what is read later has a greater number.
TAKING, READING = 341, 342


class ChangedTexts:
    """The tasks whose texts one upload changes."""

    def __init__(self, connection: Connection, owner: UUID):
        self._connection, self._owner = connection, owner
        self._tasks: set[UUID] = set()

    def before(self, operation: Any) -> None:
        """Called before the operation: a deletion takes the subtasks along."""
        if operation.table != "tasks":
            return
        if operation.op == "patch" and not OF_TEXT & operation.data.model_fields_set:
            return
        self._tasks.add(operation.row_id)
        if operation.op == "delete":
            self._tasks.update(self._subtasks([operation.row_id]))

    def _subtasks(self, tasks: list[UUID]) -> Iterable[UUID]:
        return self._connection.execute(
            text(
                "SELECT id FROM tasks WHERE owner_id = :owner AND parent_id = ANY(:tasks)"
            ),
            {"owner": self._owner, "tasks": tasks},
        ).scalars()

    def keep(self) -> None:
        """Called after the operations, so that no other row is waited for while these are held."""
        if not self._tasks:
            return
        self._connection.execute(
            text("SELECT pg_advisory_xact_lock_shared(:lock, hashtext(:owner))"),
            {"lock": TAKING, "owner": str(self._owner)},
        )
        # The subtasks of a deleted or restored task go or come back with it.
        self._connection.execute(
            text(
                """
                INSERT INTO unsent_texts (owner_id, task_id, change)
                SELECT owner_id, task_id, nextval('text_changes')
                FROM text_indexes, LATERAL (
                    SELECT unnest(CAST(:tasks AS uuid[])) AS task_id
                    UNION SELECT id FROM tasks WHERE owner_id = :owner AND parent_id = ANY(:tasks)
                    ORDER BY task_id
                ) AS changed
                WHERE owner_id = :owner
                ON CONFLICT (owner_id, task_id) DO UPDATE SET change = nextval('text_changes')
                """
            ),
            {"owner": self._owner, "tasks": list(self._tasks)},
        )


@dataclass(frozen=True)
class AssistantAddress:
    url: str
    secret: str


def assistant_from(environ: Mapping[str, str]) -> AssistantAddress | None:
    """None without both variables: the Assistant is not there."""
    url, secret = (
        environ.get("FOCUS_ASSISTANT_URL"),
        environ.get("FOCUS_ASSISTANT_SECRET"),
    )
    return AssistantAddress(url.rstrip("/"), secret) if url and secret else None


class AssistantAway(Exception):
    """The Assistant did not take a request. The texts wait."""


class TextSender:
    def __init__(self, database: Engine, assistant: AssistantAddress):
        self._database = database
        self._assistant = assistant
        self._http = build_opener(NoRedirect())
        self._is_away = False
        self.stopping = Event()

    def run(self) -> None:
        """Send what waits, again and again, until `stopping`. Of a thread of its own."""
        while not self.stopping.is_set():
            try:
                self._send_all()
                if self._is_away:
                    log.info("The Assistant takes texts again")
                self._is_away = False
            except Exception as error:  # Nothing may end the sending.
                # Once, not every three seconds. Of the database only the kind: its text may quote a note.
                if not self._is_away:
                    reason = str(error) if isinstance(error, AssistantAway) else ""
                    log.warning(
                        "Texts are not sent: %s %s", type(error).__name__, reason
                    )
                self._is_away = True
            self.stopping.wait(EVERY)

    def _send_all(self) -> None:
        answer = self._ask("GET", "/text-indexes")
        indexes = {UUID(index["owner_id"]): index["id"] for index in answer["indexes"]}
        self._take_indexes(indexes)
        for owner, index in indexes.items():
            while not self.stopping.is_set() and self._send_some(owner, index):
                pass

    def _take_indexes(self, indexes: Mapping[UUID, int]) -> None:
        with self._database.connect() as db:
            known = {
                row.owner_id: row.index_id
                for row in db.execute(text("SELECT * FROM text_indexes"))
            }
        for owner in known.keys() | indexes.keys():
            if known.get(owner) != indexes.get(owner):
                self._take_index(owner, indexes.get(owner))

    def _keep_uploads_out(self, db: Connection, owner: UUID) -> None:
        """Until the end of the transaction, those of the account that change texts."""
        db.execute(
            text("SELECT pg_advisory_xact_lock(:lock, hashtext(:owner))"),
            {"lock": TAKING, "owner": str(owner)},
        )

    def _take_index(self, owner: UUID, index: int | None) -> None:
        """Begin with all the texts of the account anew, or forget it when there is no index any more."""
        with self._database.begin() as db:
            of_owner = {"owner": owner}
            self._keep_uploads_out(db, owner)
            db.execute(
                text("DELETE FROM unsent_texts WHERE owner_id = :owner"), of_owner
            )
            db.execute(
                text("DELETE FROM text_indexes WHERE owner_id = :owner"), of_owner
            )
            if index is None:
                return
            db.execute(
                text(
                    "INSERT INTO text_indexes (owner_id, index_id) VALUES (:owner, :index)"
                ),
                {**of_owner, "index": index},
            )
            db.execute(
                text(
                    """
                    INSERT INTO unsent_texts (owner_id, task_id, change)
                    SELECT owner_id, id, nextval('text_changes') FROM tasks
                    WHERE owner_id = :owner AND deleted_at IS NULL
                    """
                ),
                of_owner,
            )

    def _send_some(self, owner: UUID, index: int) -> bool:
        """Send some of the texts that wait; False when none is left."""
        with self._database.begin() as db:
            db.execute(
                text("SELECT pg_advisory_xact_lock(:lock, hashtext(:owner))"),
                {"lock": READING, "owner": str(owner)},
            )
            # A subtask of a deleted task is deleted with it, though its own row does not say so.
            waiting = db.execute(
                text(
                    """
                    SELECT u.task_id, u.change, nextval('text_changes') AS sending, t.title, t.note
                    FROM unsent_texts u
                    JOIN text_indexes i ON i.owner_id = u.owner_id AND i.index_id = :index
                    LEFT JOIN tasks t ON t.id = u.task_id AND t.owner_id = u.owner_id AND t.deleted_at IS NULL
                        AND NOT EXISTS (SELECT FROM tasks p WHERE p.id = t.parent_id AND p.deleted_at IS NOT NULL)
                    WHERE u.owner_id = :owner ORDER BY u.change LIMIT :rows
                    """
                ),
                {"owner": owner, "index": index, "rows": BATCH_ROWS},
            ).all()
        batch, characters = [], 0
        for row in waiting:
            characters += len(row.title or "") + len(row.note or "")
            if batch and characters > BATCH_CHARACTERS:
                break
            batch.append(row)
        if not batch:
            return False
        texts = [
            {
                "task_id": str(row.task_id),
                "change": row.sending,
                "title": row.title,
                "note": row.note,
            }
            for row in batch
        ]
        if self._ask("POST", f"/text-indexes/{index}/texts", {"texts": texts}) is None:
            # The index went a moment ago: the next look tells what is instead.
            return False
        with self._database.begin() as db:
            # Apart from the uploads, which hold rows of the same tasks in an order of their own.
            self._keep_uploads_out(db, owner)
            # A task that has changed meanwhile waits again.
            db.execute(
                text(
                    """
                    DELETE FROM unsent_texts u USING unnest(CAST(:tasks AS uuid[]), CAST(:changes AS bigint[]))
                        AS sent (task_id, change)
                    WHERE u.owner_id = :owner AND u.task_id = sent.task_id AND u.change = sent.change
                    """
                ),
                {
                    "owner": owner,
                    "tasks": [row.task_id for row in batch],
                    "changes": [row.change for row in batch],
                },
            )
        return True

    def _ask(self, method: str, path: str, body: Any = None) -> Any:
        """The answer of the Assistant, empty for one without words; None for what it does not know."""
        request = Request(self._assistant.url + path, method=method)
        request.add_header("Authorization", "Bearer " + self._assistant.secret)
        if body is not None:
            request.add_header("Content-Type", "application/json")
            request.data = json.dumps(body, ensure_ascii=False).encode()
        try:
            with self._http.open(request, timeout=TIMEOUT) as response:
                return json.loads(response.read() or b"{}")
        except HTTPError as error:
            with error:
                if error.code == 404 and method == "POST":
                    return None
            raise AssistantAway(str(error.code)) from error
        except (URLError, OSError, ValueError) as error:
            raise AssistantAway(type(error).__name__) from error
