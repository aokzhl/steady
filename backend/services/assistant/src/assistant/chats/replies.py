"""Writes the replies of the model and hands them to whoever listens.

A reply does not depend on the connection that asked for it. Each event is stored under the next number
of its reply and only then sent, so a client that lost the connection goes on from the last number it has
(ADR-0016). A listener reads the stored events alone: nothing can be sent that is not stored.
"""

import asyncio
import json
import logging
import traceback
from collections.abc import (
    AsyncGenerator,
    AsyncIterator,
    Callable,
    Iterable,
    Sequence,
)
from contextlib import aclosing, suppress
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal, cast
from uuid import UUID

from pydantic_ai import (
    CancellationToken,
    DeferredToolRequests,
    ModelMessage,
    ModelResponse,
    RunContext,
    TextPart,
    UsageLimits,
)
from pydantic_ai.capabilities import AbstractCapability
from pydantic_ai.exceptions import (
    ModelAPIError,
    ModelHTTPError,
    ModelRequestTimeout,
    RunCancelled,
)
from pydantic_ai.run import AgentRunResult
from pydantic_ai.settings import ModelSettings
from pydantic_ai.ui import NativeEvent
from pydantic_ai.ui.vercel_ai import VercelAIAdapter
from pydantic_ai.ui.vercel_ai.request_types import SubmitMessage, UIMessage
from pydantic_ai.ui.vercel_ai.response_types import (
    AbortChunk,
    BaseChunk,
    DoneChunk,
    ErrorChunk,
    ReasoningDeltaChunk,
    ReasoningEndChunk,
    ReasoningStartChunk,
    TextDeltaChunk,
    TextEndChunk,
    TextStartChunk,
)
from sqlalchemy import (
    ColumnElement,
    Row,
    delete,
    func,
    insert,
    select,
    update,
)
from sqlalchemy.exc import DBAPIError
from sqlalchemy.exc import TimeoutError as PoolTimeout
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.agent.agent import ReplyAgent
from assistant.agent.context import (
    ClientContext,
    WithClientData,
    changing,
    data_for,
    instructions_for,
)
from assistant.agent.history import (
    call_ids,
    calls_since_message,
    pending_calls,
    without_calls,
    without_pending_calls,
)
from assistant.agent.instructions import CALLS_DROPPED, CALLS_USED_UP
from assistant.agent.unique_calls import UniqueCalls
from assistant.chats.messages import store_messages
from assistant.chats.tables import chats, replies, reply_events
from assistant.note_search.search import Answering, NoteSearch
from assistant.spending.service import Spending

log = logging.getLogger(__name__)

SDK_VERSION = 7
EVENT_LIFETIME = timedelta(days=1)
"""How long after its end a reply can still be read event by event. Its messages stay."""
LEASE = timedelta(seconds=15)
"""How long a reply may go without a sign of life from the process that writes it."""
POLL = 1.0
"""How often a listener looks for the events of a reply that another process writes or has closed."""
STOP_PATIENCE = 5.0
FIRST_WORD_TIMEOUT = 30.0
"""How long the model may be silent before it begins."""
ANSWER_TIMEOUT = 120.0
"""How long one answer of the model may take from the request to its last word."""
MOST_CALLS = 8
"""How many functions the model may call to answer one message of the person."""
MOST_REQUESTS = MOST_CALLS + 2
"""To the model for one reply, which goes on by itself after a search of the service: one more after each call, and
one for a model that calls against the word it was given."""

THOUGHTS = (ReasoningStartChunk, ReasoningDeltaChunk, ReasoningEndChunk)

# The client shows its own words for it. What went wrong stays in the log: the text of an exception
# may hold the request to the model.
INTERRUPTED = "interrupted"

Ending = Literal["completed", "stopped", "interrupted"]
Status = Literal["running"] | Ending


class ReplyClosed(Exception):
    """Somebody else has ended the reply, so nothing more may be added to it."""


@dataclass(frozen=True)
class Turn:
    """What the model is asked to answer. The history comes from the database, never from the client."""

    owner: UUID
    chat_id: UUID
    reply_id: UUID
    reply_key: int
    answer_id: UUID
    history: list[ModelMessage]
    message: UIMessage | None
    context: ClientContext | None
    call_ids: set[str]
    """The ids that the calls of the whole chat have, also of the messages the model is not shown."""
    model_request: int | None
    """What `Spending.reserve` gave for the first request to the model."""
    silent_model: str | None
    """The one that has kept silent for this message: the other one is asked first."""


class _Calls:
    """Lets through the first calls of a reply, as many as are left for the message."""

    def __init__(self, left: int):
        self._left = left
        self._allowed: set[str] = set()
        self.refused: set[str] = set()

    @property
    def are_used_up(self) -> bool:
        return len(self._allowed) == self._left

    def allow(self, chunk: BaseChunk) -> bool:
        call = getattr(chunk, "tool_call_id", None)
        if call is None or call in self._allowed:
            return True
        if self.are_used_up:
            self.refused.add(call)
            return False
        self._allowed.add(call)
        return True


@dataclass
class _LastWord(AbstractCapability[Answering]):
    """Lets the model only answer once the calls of the message are used up. Looked at before each request: after
    a search of the service the model goes on within one run."""

    calls: _Calls

    def get_model_settings(self) -> Callable[[RunContext[Answering]], ModelSettings]:
        return lambda _: (
            ModelSettings(tool_choice="none")
            if self.calls.are_used_up
            else ModelSettings()
        )

    def get_instructions(self) -> Callable[[RunContext[Answering]], str | None]:
        return lambda _: CALLS_USED_UP if self.calls.are_used_up else None


def without_words(error: Exception) -> str:
    """What failed and where, for the log. Its own text may quote the request to the model, or the key."""
    if isinstance(error, ModelHTTPError):
        return f"{type(error).__name__} {error.status_code}"
    if isinstance(error, ModelAPIError):
        return type(error).__name__
    frames = "".join(traceback.format_tb(error.__traceback__))
    return f"{type(error).__name__}\n{frames}"


@dataclass
class _Run:
    token: CancellationToken = field(default_factory=CancellationToken)
    changed: asyncio.Event = field(default_factory=asyncio.Event)
    silent_model: str | None = None
    task: asyncio.Task[None] | None = None

    def notify(self) -> None:
        self.changed.set()
        self.changed = asyncio.Event()


def encoded(chunk: BaseChunk) -> str:
    return chunk.encode(SDK_VERSION)


def lease_end() -> ColumnElement[datetime]:
    return func.now() + LEASE


ENDINGS: dict[Ending, list[str]] = {
    "completed": [],
    "stopped": [encoded(AbortChunk()), encoded(DoneChunk())],
    "interrupted": [encoded(ErrorChunk(error_text=INTERRUPTED)), encoded(DoneChunk())],
}
"""The last events of a reply that its writer did not end itself."""


async def end_reply(
    db: AsyncConnection,
    reply_key: int,
    status: Ending,
    events: Sequence[str],
    new_messages: Sequence[ModelMessage] = (),
    silent_model: str | None = None,
) -> bool:
    """Close a running reply with its last events and messages, all at once; False if it is closed already.

    Whoever has read the last event may send the next message, so the reply has to be over by then.
    """
    closed = (
        await db.execute(
            update(replies)
            .where(replies.c.key == reply_key, replies.c.status == "running")
            .values(
                status=status,
                finished_at=func.now(),
                last_event=replies.c.last_event + len(events),
                silent_model=func.coalesce(silent_model, replies.c.silent_model),
            )
            .returning(replies.c.chat_key, replies.c.last_event)
        )
    ).one_or_none()
    if closed is None:
        return False
    if events:
        first = closed.last_event - len(events) + 1
        await db.execute(
            insert(reply_events),
            [
                {"reply_key": reply_key, "number": number, "data": data}
                for number, data in enumerate(events, first)
            ],
        )
    if new_messages:
        await store_messages(db, closed.chat_key, reply_key, new_messages)
    return True


async def store_written_text(db: AsyncConnection, reply_key: int) -> None:
    chunks = [
        json.loads(data)
        for data in await db.scalars(
            select(reply_events.c.data)
            .where(
                reply_events.c.reply_key == reply_key,
                reply_events.c.data != encoded(DoneChunk()),
            )
            .order_by(reply_events.c.number)
        )
    ]
    text = "".join(chunk["delta"] for chunk in chunks if chunk["type"] == "text-delta")
    if text:
        chat_key = (
            await db.execute(
                select(replies.c.chat_key).where(replies.c.key == reply_key)
            )
        ).scalar_one()
        written = ModelResponse(parts=[TextPart(content=text)], state="interrupted")
        await store_messages(db, chat_key, reply_key, [written])


async def reply_of(
    engine: AsyncEngine, owner: UUID, chat_id: UUID, reply_id: UUID
) -> Row | None:
    async with engine.connect() as db:
        return (
            await db.execute(
                select(replies)
                .join(chats)
                .where(
                    chats.c.owner_id == owner,
                    chats.c.id == chat_id,
                    replies.c.id == reply_id,
                )
            )
        ).one_or_none()


class Replies:
    """The replies that this process writes, and the events of all replies."""

    def __init__(
        self,
        engine: AsyncEngine,
        agent: ReplyAgent,
        spending: Spending,
        search: NoteSearch,
    ):
        self._engine = engine
        self._agent = agent
        self._spending = spending
        self._search = search
        self._runs: dict[int, _Run] = {}

    def start(self, turn: Turn) -> None:
        """Let the model answer. The caller has stored the reply as running."""
        run = _Run()
        self._runs[turn.reply_key] = run
        run.task = asyncio.create_task(self._write(run, turn))

    async def stop(self, reply_key: int) -> None:
        """End the reply and keep what is written; nothing happens to one that is over."""
        run = self._runs.get(reply_key)
        if run and run.task:
            run.token.cancel()
            await asyncio.wait({run.task}, timeout=STOP_PATIENCE)
        # Another process writes the reply, or the model does not let go of it: the writer finds the
        # reply closed and drops what it has, so the written text comes from the events.
        async with self._engine.begin() as db:
            if await end_reply(db, reply_key, "stopped", ENDINGS["stopped"]):
                await store_written_text(db, reply_key)

    async def stop_all(self, owner: UUID) -> None:
        """End every reply to the account."""
        async with self._engine.connect() as db:
            running = (
                await db.scalars(
                    select(replies.c.key)
                    .join(chats)
                    .where(chats.c.owner_id == owner, replies.c.status == "running")
                )
            ).all()
        await asyncio.gather(*(self.stop(reply_key) for reply_key in running))

    def drop(self, reply_keys: Iterable[int]) -> None:
        """Let go of replies that are deleted; another process finds that out by itself."""
        for reply_key in reply_keys:
            if run := self._runs.get(reply_key):
                run.token.cancel()

    async def follow(
        self, reply_key: int, after: int
    ) -> AsyncIterator[tuple[int, str]]:
        """The numbered events after the given one, as they are stored, until the reply is over."""
        while True:
            run = self._runs.get(reply_key)
            # Taken before the reading, or an event stored right after it would go unnoticed.
            changed = run.changed if run else asyncio.Event()
            async with self._engine.connect() as db:
                status = (
                    await db.execute(
                        select(replies.c.status).where(replies.c.key == reply_key)
                    )
                ).scalar_one_or_none()
                events = (
                    await db.execute(
                        select(reply_events.c.number, reply_events.c.data)
                        .where(
                            reply_events.c.reply_key == reply_key,
                            reply_events.c.number > after,
                        )
                        .order_by(reply_events.c.number)
                    )
                ).all()
            for event in events:
                yield event.number, event.data
                after = event.number
            # The status is read first, so a finished reply has shown all its events.
            if status != "running":
                return
            with suppress(TimeoutError):
                async with asyncio.timeout(POLL):
                    await changed.wait()

    async def tend(self) -> None:
        """Keep the replies of this process alive, close the abandoned ones and delete old events."""
        while True:
            try:
                await self._renew_leases()
                await self._close_abandoned()
                await self._delete_old_events()
            except (DBAPIError, PoolTimeout) as error:
                log.warning("Could not tend the replies: %s", type(error).__name__)
            await asyncio.sleep(LEASE.total_seconds() / 3)

    async def shut_down(self) -> None:
        tasks = [run.task for run in self._runs.values() if run.task]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def _write(self, run: _Run, turn: Turn) -> None:
        try:
            await self._answer(run, turn)
        except ReplyClosed:
            log.info("Reply %s was closed while it was written", turn.reply_id)
        except asyncio.CancelledError:
            await self._close(turn.reply_key, "interrupted")
            raise
        except Exception as error:
            log.error(
                "Could not write reply %s: %s", turn.reply_id, without_words(error)
            )
            # When the database is away as well, the lease runs out and `tend` closes the reply.
            with suppress(DBAPIError, PoolTimeout):
                await self._close(turn.reply_key, "interrupted")
        finally:
            del self._runs[turn.reply_key]
            run.notify()

    async def _answer(self, run: _Run, turn: Turn) -> None:
        status: Ending | None = None
        new_messages: list[ModelMessage] = []
        last_events: list[str] = []
        called = 0 if turn.message else calls_since_message(turn.history)
        calls = _Calls(max(MOST_CALLS - called, 0))
        ends_on_refused = False

        settings = ModelSettings(
            first_event_timeout=FIRST_WORD_TIMEOUT, request_timeout=ANSWER_TIMEOUT
        )

        def completed(result: AgentRunResult[str | DeferredToolRequests]) -> None:
            nonlocal status, new_messages, ends_on_refused
            status = "completed"
            answers = [m for m in result.new_messages() if isinstance(m, ModelResponse)]
            ends_on_refused = bool(call_ids(answers[-1:]) & calls.refused)
            new_messages = without_calls(result.new_messages(), calls.refused)

        def stopped(cancelled: RunCancelled) -> None:
            nonlocal status, new_messages
            status = "stopped"
            new_messages = without_pending_calls(cancelled.new_messages())

        adapter = VercelAIAdapter(
            agent=self._agent,
            run_input=SubmitMessage(
                id=str(turn.chat_id), messages=[turn.message] if turn.message else []
            ),
            sdk_version=SDK_VERSION,
            server_message_id=str(turn.answer_id),
            manage_message_history="server",
        )
        chunks = adapter.transform_stream(
            self._logged(
                adapter.run_stream_native(
                    message_history=turn.history,
                    cancellation_token=run.token,
                    model=UniqueCalls(
                        self._spending.metered(
                            turn.owner,
                            turn.reply_key,
                            turn.model_request,
                            turn.silent_model,
                        ),
                        turn.call_ids,
                    ),
                    model_settings=settings,
                    usage_limits=UsageLimits(request_limit=MOST_REQUESTS),
                    deps=Answering(turn.owner, self._search, calls.refused),
                    instructions=changing(instructions_for(turn.context)),
                    capabilities=[
                        WithClientData(data_for(turn.context)),
                        _LastWord(calls),
                    ],
                ),
                turn,
                run,
            ),
            on_complete=completed,
            on_cancel=stopped,
        )
        async with aclosing(cast(AsyncGenerator[BaseChunk], chunks)):
            async for chunk in chunks:
                # What the model thinks is for the model alone, and it is kept for it in the messages.
                if isinstance(chunk, THOUGHTS) or not calls.allow(chunk):
                    continue
                if isinstance(chunk, ErrorChunk):
                    status, chunk = "interrupted", ErrorChunk(error_text=INTERRUPTED)
                if status is None:
                    await self._append(run, turn.reply_key, encoded(chunk))
                else:
                    # What is left says only that the reply is over, and is stored together with that.
                    last_events.append(encoded(chunk))
        if (
            status == "completed"
            and ends_on_refused
            and not pending_calls(new_messages)
        ):
            closing = str(turn.reply_id)
            last_events[:0] = [
                encoded(TextStartChunk(id=closing)),
                encoded(TextDeltaChunk(id=closing, delta=CALLS_DROPPED)),
                encoded(TextEndChunk(id=closing)),
            ]
            new_messages.append(ModelResponse(parts=[TextPart(content=CALLS_DROPPED)]))
        async with self._engine.begin() as db:
            await end_reply(
                db,
                turn.reply_key,
                status or "interrupted",
                last_events,
                new_messages,
                run.silent_model,
            )

    async def _logged(
        self, stream: AsyncIterator[NativeEvent], turn: Turn, run: _Run
    ) -> AsyncIterator[NativeEvent]:
        """The events of a run, with its failure logged: the adapter turns it into an event."""
        try:
            async with aclosing(cast(AsyncGenerator[NativeEvent], stream)):
                async for event in stream:
                    yield event
        except RunCancelled:
            raise
        except Exception as error:
            if (
                isinstance(error, ModelRequestTimeout)
                and error.setting == "first_event_timeout"
            ):
                run.silent_model = error.model_name
            log.error(
                "The model failed in reply %s: %s", turn.reply_id, without_words(error)
            )
            raise

    async def _append(self, run: _Run, reply_key: int, data: str) -> None:
        async with self._engine.begin() as db:
            number = await db.scalar(
                update(replies)
                .where(replies.c.key == reply_key, replies.c.status == "running")
                .values(last_event=replies.c.last_event + 1)
                .returning(replies.c.last_event)
            )
            if number is None:
                raise ReplyClosed
            await db.execute(
                insert(reply_events).values(
                    reply_key=reply_key, number=number, data=data
                )
            )
        run.notify()

    async def _close(self, reply_key: int, status: Ending) -> None:
        async with self._engine.begin() as db:
            await end_reply(db, reply_key, status, ENDINGS[status])

    async def _renew_leases(self) -> None:
        runs = dict(self._runs)
        if not runs:
            return
        async with self._engine.begin() as db:
            renewed = set(
                await db.scalars(
                    update(replies)
                    .where(replies.c.key.in_(runs), replies.c.status == "running")
                    .values(alive_until=lease_end())
                    .returning(replies.c.key)
                )
            )
        for reply_key in runs.keys() - renewed:
            # Closed by another process: a silent model would not notice it for long.
            runs[reply_key].token.cancel()

    async def _close_abandoned(self) -> None:
        async with self._engine.connect() as db:
            abandoned = (
                await db.scalars(
                    select(replies.c.key).where(
                        replies.c.status == "running",
                        replies.c.alive_until < func.now(),
                    )
                )
            ).all()
        for reply_key in abandoned:
            log.warning("Closing a reply that nobody writes any more")
            await self._close(reply_key, "interrupted")

    async def _delete_old_events(self) -> None:
        old = (
            select(replies.c.key)
            .where(
                ~replies.c.events_deleted,
                replies.c.finished_at < func.now() - EVENT_LIFETIME,
            )
            .limit(100)
        )
        async with self._engine.begin() as db:
            keys = (
                await db.scalars(
                    update(replies)
                    .where(replies.c.key.in_(old))
                    .values(events_deleted=True)
                    .returning(replies.c.key)
                )
            ).all()
            if keys:
                await db.execute(
                    delete(reply_events).where(reply_events.c.reply_key.in_(keys))
                )
