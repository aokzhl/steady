import logging
import os
from asyncio import create_task, sleep, wait
from collections.abc import AsyncGenerator, Awaitable, Callable, Sequence
from time import monotonic
from typing import Annotated

from fastapi import Depends, FastAPI

from assistant.access.router import router as access_router
from assistant.chats.dependencies import ReplyService
from assistant.chats.replies import without_words
from assistant.chats.router import refuse_over_limit
from assistant.chats.router import router as chats_router
from assistant.consent.dependencies import ShownText
from assistant.core.auth import KeysOfSso
from assistant.core.database import Database, shared_engine
from assistant.core.health import router as health_router
from assistant.note_search.dependencies import (
    ConfiguredAccess,
    TextIndexer,
    configured_access,
)
from assistant.note_search.internal_api import internal_server
from assistant.spending.dependencies import SpendingService
from assistant.spending.service import LimitReached
from assistant.tools.registry import webhooks

# Its banner asks pydantic.dev for newer versions once a day; a server has nobody to show them to.
os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")

# The results of functions carry up to fifty tasks with their notes.
MAX_BODY = 4 * 1024 * 1024

log = logging.getLogger(__name__)

PAUSES = (15.0, 60.0, 300.0)
"""Seconds before a background task runs again after it has failed once, twice and so on. The keys of sso are not
asked for twice within ten seconds, so a shorter one would do nothing for them."""
REPLY_PAUSES = (5.0, 10.0)
"""For the replies: those being written count as abandoned when nobody tends them for fifteen seconds."""


async def kept_going(
    name: str, tend: Callable[[], Awaitable[None]], pauses: Sequence[float] = PAUSES
) -> None:
    """Runs a background task, and runs it again when it fails with an error that it does not expect itself.

    The pauses begin anew when it has worked for longer than the longest of them.
    """
    failures = 0
    while True:
        started = monotonic()
        try:
            return await tend()
        except Exception as error:
            log.error("The background task %r failed: %s", name, without_words(error))
        if monotonic() - started > pauses[-1]:
            failures = 0
        await sleep(pauses[min(failures, len(pauses) - 1)])
        failures += 1


async def background_tasks(
    replies: ReplyService,
    spending: SpendingService,
    indexer: TextIndexer,
    keys: KeysOfSso,
) -> AsyncGenerator[None]:
    """What goes on without a request. It needs all of these, so it stops before any of them."""
    tasks = [
        create_task(kept_going("replies", replies.tend, REPLY_PAUSES)),
        create_task(kept_going("spending", spending.tend)),
        create_task(kept_going("index", indexer.tend)),
    ]
    if keys:
        tasks.append(create_task(kept_going("keys", keys.tend)))
    try:
        yield
    finally:
        for task in tasks:
            # Again when it goes on: an error in the middle of its work can take the place of the cancellation.
            while not task.done():
                task.cancel()
                await wait([task], timeout=1)


async def service_for_focus(
    _: Annotated[None, Depends(background_tasks, scope="lifespan")],
    engine: Database,
    access: ConfiguredAccess,
    text: ShownText,
) -> AsyncGenerator[None]:
    """The internal API. Focus may call only while all the rest works, so it starts last and stops first."""
    async with internal_server(engine, access, text):
        yield


def create_app() -> FastAPI:
    app = FastAPI(
        title="Steady Assistant",
        version="0.1.0",
        max_body_size=MAX_BODY,
        webhooks=webhooks,
        # The order of the start, and the stop goes back through it. Wrong settings stop the start before any work
        # begins: those not named here are read for what `background_tasks` needs. No route asks for the last two.
        dependencies=[
            Depends(shared_engine, scope="lifespan"),
            Depends(configured_access, scope="lifespan"),
            Depends(background_tasks, scope="lifespan"),
            Depends(service_for_focus, scope="lifespan"),
        ],
    )

    app.include_router(access_router)
    app.include_router(chats_router)
    app.include_router(health_router)
    app.add_exception_handler(LimitReached, refuse_over_limit)

    return app
