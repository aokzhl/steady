from typing import Literal

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import Engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout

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
