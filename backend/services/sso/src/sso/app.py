import secrets
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError

from sso.core import settings
from sso.core.database import open_database
from sso.core.hashing import HashingRequests
from sso.core.health import router as health_router
from sso.core.http import invalid_input
from sso.core.signing import configured_signing_key
from sso.mail.outbox import Outbox
from sso.mail.transports import MailTransport, configured_transport
from sso.registration.router import router as registration_router
from sso.sessions.router import router as sessions_router


def create_app(
    database_url: str | None = None, mail: MailTransport | None = None
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        app.state.issuer = settings.issuer()
        app.state.signer = configured_signing_key(app.state.issuer)
        # Without a signing key, as in Compose, codes do not outlive the process.
        app.state.code_key = (
            app.state.signer.derived_secret(b"steady email codes")
            if app.state.signer
            else secrets.token_bytes(32)
        )
        app.state.hashing = HashingRequests()
        transport = mail or configured_transport()
        app.state.outbox = Outbox(transport) if transport else None
        engine = open_database(database_url or settings.database_url())
        app.state.database = engine
        try:
            yield
        finally:
            if app.state.outbox:
                app.state.outbox.close()
            engine.dispose()

    app = FastAPI(title="Steady sso", version="0.1.0", lifespan=lifespan)
    app.exception_handler(RequestValidationError)(invalid_input)
    app.include_router(sessions_router)
    app.include_router(registration_router)
    app.include_router(health_router)
    return app
