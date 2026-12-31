from typing import Literal

from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from focus.core.database import EngineDependency

router = APIRouter()


class ReadyStatus(BaseModel):
    status: Literal["ready"]


class UnavailableStatus(BaseModel):
    status: Literal["unavailable"]


@router.get(
    "/health/ready",
    operation_id="getFocusReadiness",
    response_model=ReadyStatus,
    responses={
        503: {"model": UnavailableStatus, "description": "PostgreSQL unavailable"}
    },
)
def readiness(
    response: Response, engine: EngineDependency
) -> ReadyStatus | JSONResponse:
    response.headers["Cache-Control"] = "no-store"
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
