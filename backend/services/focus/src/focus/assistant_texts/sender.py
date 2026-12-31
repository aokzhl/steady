"""Hands the titles and the notes of the tasks to the Assistant, which searches them by their meaning (ADR-0016).

`TextSender` sends what the tasks hold by then, not what they held when they changed. Without the address and
the secret in the environment nothing is sent.
"""

import logging
from collections.abc import Mapping
from threading import Event
from uuid import UUID

from sqlalchemy import Engine

from focus.assistant_texts import repository
from focus.assistant_texts.client import (
    AssistantAddress,
    AssistantAway,
    AssistantClient,
)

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
            known = repository.known_indexes(db)
        for owner in known.keys() | indexes.keys():
            if known.get(owner) != indexes.get(owner):
                self._take_index(owner, indexes.get(owner))

    def _take_index(self, owner: UUID, index: int | None) -> None:
        """Begin with all the texts of the account anew, or forget it when there is no index any more."""
        with self._database.begin() as db:
            repository.keep_uploads_out(db, owner)
            repository.delete_all_texts(db, owner)
            repository.delete_index(db, owner)
            if index is None:
                return
            repository.add_index(db, owner, index)
            repository.add_all_texts(db, owner)

    def _send_some(self, owner: UUID, index: int) -> bool:
        """Send some of the texts that wait; False when none is left."""
        with self._database.begin() as db:
            repository.keep_readers_out(db, owner)
            waiting = repository.unsent_texts(db, owner, index, BATCH_ROWS)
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
            repository.keep_uploads_out(db, owner)
            repository.delete_sent_texts(
                db, owner, {row.task_id: row.change for row in batch}
            )
        return True
