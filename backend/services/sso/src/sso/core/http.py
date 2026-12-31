from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

NO_STORE = {"Cache-Control": "no-store"}


class ErrorDetail(BaseModel):
    detail: str


async def invalid_input(
    request: Request, error: RequestValidationError
) -> JSONResponse:
    """Says nothing of the input, which may hold a password."""
    return JSONResponse({"detail": "Invalid request"}, status_code=422)
