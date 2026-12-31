"""Hands the titles and the notes of the tasks to the Assistant, which searches them by their meaning (ADR-0016).

`TextSender` sends what the tasks hold by then, not what they held when they changed. Without the address and
the secret in the environment nothing is sent.
"""

import logging
from collections.abc import Mapping
from threading import Event
from uuid import UUID

from sqlalchemy import Connection, Engine, text

from focus.assistant_texts.changed_texts import READING, TAKING
from focus.assistant_texts.client import (
    AssistantAddress,
    AssistantAway,
    AssistantClient,
)
from focus.task_changes.task_texts import KEPT_TASKS, TEXTS

log = logging.getLogger(__name__)

EVERY = 3.0
"""Seconds between looks for consents and texts."""
BATCH_ROWS = 100
BATCH_CHARACTERS = 1_000_000
"""The Assistant takes eight megabytes at once. A longer batch is cut, but one text always goes."""


class TextSender:
    def __init__(self, database: Engine, assistant: AssistantAddress):
        self._database = database
        self._assistant = AssistantClient(assistant)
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
        answer = self._assistant.ask("GET", "/text-indexes")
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
                    f"""
                    INSERT INTO unsent_texts (owner_id, task_id, change)
                    SELECT owner_id, id, nextval('text_changes') FROM ({KEPT_TASKS}) AS kept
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
            waiting = db.execute(
                text(
                    f"""
                    SELECT u.task_id, u.change, nextval('text_changes') AS sending, t.title, t.note
                    FROM unsent_texts u
                    JOIN text_indexes i ON i.owner_id = u.owner_id AND i.index_id = :index
                    LEFT JOIN ({TEXTS}) AS t ON t.id = u.task_id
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
        path = f"/text-indexes/{index}/texts"
        if self._assistant.ask("POST", path, {"texts": texts}) is None:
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
