from typing import Literal

from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from assistant.core.database import Database

router = APIRouter()


class ReadyStatus(BaseModel):
    status: Literal["ready"]


class UnavailableStatus(BaseModel):
    status: Literal["unavailable"]


@router.get(
    "/health/ready",
    operation_id="getAssistantReadiness",
    response_model=ReadyStatus,
    responses={
        503: {"model": UnavailableStatus, "description": "PostgreSQL unavailable"}
    },
)
async def readiness(response: Response, engine: Database) -> ReadyStatus | JSONResponse:
    response.headers["Cache-Control"] = "no-store"
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
    except (OperationalError, PoolTimeout):
        return JSONResponse(
            status_code=503,
            content=UnavailableStatus(status="unavailable").model_dump(),
            headers={"Cache-Control": "no-store"},
        )
    return ReadyStatus(status="ready")
