import os
from asyncio import CancelledError, create_task, sleep, to_thread
from collections.abc import AsyncGenerator, Sequence
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from pydantic_ai import ToolDefinition
from pydantic_ai.models import Model

from assistant.access.router import router as access_router
from assistant.agent.agent import assistant_agent
from assistant.chats.replies import Replies
from assistant.chats.router import refuse_over_limit
from assistant.chats.router import router as chats_router
from assistant.consent.providers import providers_from
from assistant.consent.service import ConsentText
from assistant.core import settings
from assistant.core.auth import SigningKeys
from assistant.core.database import open_database
from assistant.core.health import router as health_router
from assistant.llm.chat_model import ChatModel
from assistant.llm.dependencies import chat_model_from, embedder_from
from assistant.llm.embedder import Embedder
from assistant.note_search.internal_api import (
    InternalAccess,
    internal_access_from,
    internal_server,
)
from assistant.note_search.search import NoteSearch
from assistant.note_search.vectors import Indexer, Vectors
from assistant.spending.limits import Limits, limits_from
from assistant.spending.service import LimitReached, Spending
from assistant.tools.registry import CLIENT_FUNCTIONS, webhooks

# Its banner asks pydantic.dev for newer versions once a day; a server has nobody to show them to.
os.environ.setdefault("PYDANTIC_AI_NO_BANNER", "1")

# The results of functions carry up to fifty tasks with their notes.
MAX_BODY = 4 * 1024 * 1024


def create_app(
    database_url: str | None = None,
    model: Model | None = None,
    tools: Sequence[ToolDefinition] = CLIENT_FUNCTIONS,
    limits: Limits | None = None,
    consent: ConsentText | None = None,
    embedder: Embedder | None = None,
    internal: InternalAccess | None = None,
) -> FastAPI:
    """`tools` are the functions the client carries out: a reply ends on a call of one.

    The environment names the models, the limits and the way in for Focus that are not given.
    """
    chat_model = ChatModel(model) if model else chat_model_from(os.environ)
    limits = limits or limits_from(os.environ)
    embedder = embedder or embedder_from(os.environ)
    internal = internal or internal_access_from(os.environ)
    text_of_consent = consent or providers_from(os.environ).consent
    agent = assistant_agent(chat_model.model, tools)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        engine = open_database(database_url or settings.database_url())
        app.state.database = engine
        url = settings.jwks_url()
        app.state.issuer = settings.issuer()
        if url and not (app.state.issuer or "").startswith("https://"):
            raise ValueError("ASSISTANT_ISSUER requires HTTPS")
        keys = SigningKeys(url) if url else None
        app.state.signing_keys = keys
        spending = Spending(engine, chat_model, limits)
        app.state.spending = spending
        app.state.consent = text_of_consent
        vectors = Vectors(embedder, spending)
        replies = Replies(engine, agent, spending, NoteSearch(engine, vectors))
        app.state.replies = replies

        async def update_keys(keys: SigningKeys) -> None:
            while True:
                await to_thread(keys.refresh)
                await sleep(300)

        tasks = [
            create_task(replies.tend()),
            create_task(spending.tend()),
            create_task(Indexer(engine, vectors, text_of_consent).tend()),
        ]
        if keys:
            tasks.append(create_task(update_keys(keys)))
        try:
            async with internal_server(engine, internal, text_of_consent):
                yield
        finally:
            for task in tasks:
                task.cancel()
                with suppress(CancelledError):
                    await task
            await replies.shut_down()
            await spending.shut_down()
            await vectors.close()
            await engine.dispose()

    app = FastAPI(
        title="Steady Assistant",
        version="0.1.0",
        lifespan=lifespan,
        max_body_size=MAX_BODY,
        webhooks=webhooks,
    )

    app.include_router(access_router)
    app.include_router(chats_router)
    app.include_router(health_router)
    app.add_exception_handler(LimitReached, refuse_over_limit)

    return app
