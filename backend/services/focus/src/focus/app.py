import os
from asyncio import CancelledError, create_task, sleep, to_thread
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager, suppress
from threading import Thread

from fastapi import FastAPI

from focus.assistant_texts.changed_texts import keep_changed_texts
from focus.assistant_texts.client import assistant_from
from focus.assistant_texts.sender import TextSender
from focus.core import settings
from focus.core.auth import SigningKeys
from focus.core.auth import router as auth_router
from focus.core.database import open_database
from focus.core.health import router as health_router
from focus.task_changes.router import task_changes_router
from focus.task_changes.synced_table import SyncedTable
from focus.task_changes.tables import TASK_TABLES


def create_app(
    database_url: str | None = None, tables: tuple[SyncedTable, ...] = TASK_TABLES
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        engine = open_database(database_url or settings.database_url())
        app.state.database = engine
        url = settings.jwks_url()
        app.state.issuer = settings.issuer()
        if url and not (app.state.issuer or "").startswith("https://"):
            raise ValueError("FOCUS_ISSUER requires HTTPS")
        keys = SigningKeys(url) if url else None
        app.state.signing_keys = keys

        async def update_keys(keys: SigningKeys) -> None:
            while True:
                await to_thread(keys.refresh)
                await sleep(300)

        assistant = assistant_from(os.environ)
        sender = TextSender(engine, assistant) if assistant else None
        sending = Thread(target=sender.run, daemon=True) if sender else None
        if sending:
            sending.start()

        task = create_task(update_keys(keys)) if keys else None
        try:
            yield
        finally:
            if task:
                task.cancel()
                with suppress(CancelledError):
                    await task
            if sender and sending:
                sender.stopping.set()
                await to_thread(sending.join, 3)
            engine.dispose()

    app = FastAPI(title="Steady Focus", version="0.1.0", lifespan=lifespan)

    app.include_router(auth_router)
    app.include_router(task_changes_router(tables, keep_changed_texts))
    app.include_router(health_router)
    return app
