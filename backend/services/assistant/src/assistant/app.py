import os
from asyncio import CancelledError, create_task
from collections.abc import AsyncGenerator
from contextlib import suppress
from typing import Annotated

from fastapi import Depends, FastAPI

from assistant.access.router import router as access_router
from assistant.chats.dependencies import ReplyService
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


async def background_tasks(
    replies: ReplyService,
    spending: SpendingService,
    indexer: TextIndexer,
    keys: KeysOfSso,
) -> AsyncGenerator[None]:
    """What goes on without a request. It needs all of these, so it stops before any of them."""
    tasks = [
        create_task(replies.tend()),
        create_task(spending.tend()),
        create_task(indexer.tend()),
    ]
    if keys:
        tasks.append(create_task(keys.tend()))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
            with suppress(CancelledError):
                await task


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
