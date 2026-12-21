import os
from asyncio import CancelledError, create_task, sleep, to_thread
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager, suppress
from typing import Literal

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import Engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from focus.auth import SigningKeys
from focus.auth import router as auth_router
from focus.database import database_url as configured_database_url
from focus.database import open_database
from focus.task_tables import TASK_TABLES, SyncedTable
from focus.tasks import task_changes_router


class ReadyStatus(BaseModel):
    status: Literal["ready"]


class UnavailableStatus(BaseModel):
    status: Literal["unavailable"]


def create_app(
    database_url: str | None = None, tables: tuple[SyncedTable, ...] = TASK_TABLES
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        engine = open_database(database_url or configured_database_url())
        app.state.database = engine
        url = os.environ.get("FOCUS_JWKS_URL")
        app.state.issuer = os.environ.get("FOCUS_ISSUER")
        if url and not (app.state.issuer or "").startswith("https://"):
            raise ValueError("FOCUS_ISSUER requires HTTPS")
        keys = SigningKeys(url) if url else None
        app.state.signing_keys = keys

        async def update_keys(keys: SigningKeys) -> None:
            while True:
                await to_thread(keys.refresh)
                await sleep(300)

        task = create_task(update_keys(keys)) if keys else None
        try:
            yield
        finally:
            if task:
                task.cancel()
                with suppress(CancelledError):
                    await task
            engine.dispose()

    app = FastAPI(title="Steady Focus", version="0.1.0", lifespan=lifespan)

    app.include_router(auth_router)
    app.include_router(task_changes_router(tables))

    @app.get(
        "/health/ready",
        operation_id="getFocusReadiness",
        response_model=ReadyStatus,
        responses={
            503: {"model": UnavailableStatus, "description": "PostgreSQL unavailable"}
        },
    )
    def readiness(request: Request, response: Response) -> ReadyStatus | JSONResponse:
        response.headers["Cache-Control"] = "no-store"
        engine: Engine = request.app.state.database
        try:
            with engine.connect() as connection:
                connection.execute(text("SELECT 1"))
        except (OperationalError, PoolTimeout):
            return JSONResponse(
                status_code=503,
                content=UnavailableStatus(status="unavailable").model_dump(),
                headers={"Cache-Control": "no-store"},
            )
        return ReadyStatus(status="ready")

    return app
