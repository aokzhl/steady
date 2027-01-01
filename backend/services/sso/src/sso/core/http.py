from urllib.request import HTTPRedirectHandler

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

NO_STORE = {"Cache-Control": "no-store"}


class ErrorDetail(BaseModel):
    detail: str


class NoRedirects(HTTPRedirectHandler):
    """For the requests of sso to other services: a redirect would take their secrets elsewhere."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


async def invalid_input(
    request: Request, error: RequestValidationError
) -> JSONResponse:
    """Says nothing of the input, which may hold a password."""
    return JSONResponse({"detail": "Invalid request"}, status_code=422)
