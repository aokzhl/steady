from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError

from sso.core.access_log import keep_queries_out
from sso.core.health import router as health_router
from sso.core.http import invalid_input
from sso.providers.router import router as providers_router
from sso.registration.router import router as registration_router
from sso.sessions.router import router as sessions_router


def create_app() -> FastAPI:
    keep_queries_out()
    app = FastAPI(title="Steady sso", version="0.1.0")
    app.exception_handler(RequestValidationError)(invalid_input)
    app.include_router(sessions_router)
    app.include_router(registration_router)
    app.include_router(providers_router)
    app.include_router(health_router)
    return app
