import os
import secrets
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import Engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from sso.database import database_url as configured_database_url
from sso.database import open_database
from sso.exchanged_tokens import router as exchanged_tokens_router
from sso.hashing import HashingRequests
from sso.mail import MailTransport, Outbox, configured_transport
from sso.registration import router as registration_router
from sso.sessions import SigningKey
from sso.sessions import router as session_router


class ReadyStatus(BaseModel):
    status: Literal["ready"]


class UnavailableStatus(BaseModel):
    status: Literal["unavailable"]


def create_app(
    database_url: str | None = None, mail: MailTransport | None = None
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        app.state.issuer = os.environ.get("SSO_ISSUER")
        key_file = os.environ.get("SSO_SIGNING_KEY_FILE")
        # Hosts without secret files, such as Railway, pass the PEM itself.
        key_pem = os.environ.get("SSO_SIGNING_KEY")
        if key_file and key_pem:
            raise ValueError("Set SSO_SIGNING_KEY_FILE or SSO_SIGNING_KEY, not both")
        if (key_file or key_pem) and urlsplit(app.state.issuer or "").scheme != "https":
            raise ValueError("SSO_ISSUER must be an HTTPS origin")
        if key_file:
            app.state.signer = SigningKey(key_file)
        elif key_pem:
            app.state.signer = SigningKey.from_pem(key_pem.encode("ascii"))
        else:
            app.state.signer = None
        # Without a signing key, as in Compose, codes do not outlive the process.
        app.state.code_key = (
            app.state.signer.derived_secret(b"steady email codes")
            if app.state.signer
            else secrets.token_bytes(32)
        )
        app.state.hashing = HashingRequests()
        transport = mail or configured_transport()
        app.state.outbox = Outbox(transport) if transport else None
        engine = open_database(database_url or configured_database_url())
        app.state.database = engine
        try:
            yield
        finally:
            if app.state.outbox:
                app.state.outbox.close()
            engine.dispose()

    app = FastAPI(title="Steady sso", version="0.1.0", lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def invalid_input(
        request: Request, error: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse({"detail": "Invalid request"}, status_code=422)

    app.include_router(session_router)
    app.include_router(exchanged_tokens_router)
    app.include_router(registration_router)

    @app.get(
        "/health/ready",
        operation_id="getSsoReadiness",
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
