from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import Engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from focus.database import database_url as configured_database_url
from focus.database import open_database


class ReadyStatus(BaseModel):
    status: Literal["ready"]


class UnavailableStatus(BaseModel):
    status: Literal["unavailable"]


def create_app(database_url: str | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        engine = open_database(database_url or configured_database_url())
        app.state.database = engine
        try:
            yield
        finally:
            engine.dispose()

    app = FastAPI(title="Steady Focus", version="0.1.0", lifespan=lifespan)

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
