import os
from asyncio import CancelledError, create_task, sleep, to_thread
from collections.abc import AsyncGenerator, Sequence
from contextlib import asynccontextmanager, suppress
from typing import Literal

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from pydantic_ai import Agent, DeferredToolRequests, ExternalToolset, ToolDefinition
from pydantic_ai.models import Model
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout
from sqlalchemy.ext.asyncio import AsyncEngine

from assistant.access import router as access_router
from assistant.auth import SigningKeys
from assistant.chat_model import ChatModel
from assistant.chats import refuse_over_limit
from assistant.chats import router as chats_router
from assistant.consent import CONSENT, ConsentText
from assistant.database import database_url as configured_database_url
from assistant.database import open_database
from assistant.instructions import NO_FUNCTIONS, ROLE
from assistant.replies import Replies
from assistant.settings import Limits, chat_model_from, limits_from
from assistant.spending import LimitReached, Spending

# Its banner asks pydantic.dev for newer versions once a day; a server has nobody to show them to.
os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")

# The results of functions carry up to fifty tasks with their notes.
MAX_BODY = 4 * 1024 * 1024


class ReadyStatus(BaseModel):
    status: Literal["ready"]


class UnavailableStatus(BaseModel):
    status: Literal["unavailable"]


def create_app(
    database_url: str | None = None,
    model: Model | None = None,
    tools: Sequence[ToolDefinition] = (),
    limits: Limits | None = None,
    consent: ConsentText = CONSENT,
) -> FastAPI:
    """`tools` are the functions the client carries out: a reply ends on a call of one.

    The environment names the model and the limits that are not given.
    """
    chat_model = ChatModel(model) if model else chat_model_from(os.environ)
    limits = limits or limits_from(os.environ)
    agent = Agent(
        chat_model.model,
        instructions=ROLE if tools else [ROLE, NO_FUNCTIONS],
        output_type=[str, DeferredToolRequests],
        toolsets=[ExternalToolset(list(tools))],
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        engine = open_database(database_url or configured_database_url())
        app.state.database = engine
        url = os.environ.get("ASSISTANT_JWKS_URL")
        app.state.issuer = os.environ.get("ASSISTANT_ISSUER")
        if url and not (app.state.issuer or "").startswith("https://"):
            raise ValueError("ASSISTANT_ISSUER requires HTTPS")
        keys = SigningKeys(url) if url else None
        app.state.signing_keys = keys
        spending = Spending(engine, chat_model, limits)
        app.state.spending = spending
        app.state.consent = consent
        replies = Replies(engine, agent, spending)
        app.state.replies = replies

        async def update_keys(keys: SigningKeys) -> None:
            while True:
                await to_thread(keys.refresh)
                await sleep(300)

        tasks = [create_task(replies.tend()), create_task(spending.tend())]
        if keys:
            tasks.append(create_task(update_keys(keys)))
        try:
            yield
        finally:
            for task in tasks:
                task.cancel()
                with suppress(CancelledError):
                    await task
            await replies.shut_down()
            await spending.shut_down()
            await engine.dispose()

    app = FastAPI(
        title="Steady Assistant",
        version="0.1.0",
        lifespan=lifespan,
        max_body_size=MAX_BODY,
    )

    app.include_router(access_router)
    app.include_router(chats_router)
    app.add_exception_handler(LimitReached, refuse_over_limit)

    @app.get(
        "/health/ready",
        operation_id="getAssistantReadiness",
        response_model=ReadyStatus,
        responses={
            503: {"model": UnavailableStatus, "description": "PostgreSQL unavailable"}
        },
    )
    async def readiness(
        request: Request, response: Response
    ) -> ReadyStatus | JSONResponse:
        response.headers["Cache-Control"] = "no-store"
        engine: AsyncEngine = request.app.state.database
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

    return app
