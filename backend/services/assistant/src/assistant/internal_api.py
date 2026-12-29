"""What Focus calls to hand over the texts of the tasks.

It listens on a port of its own, `ASSISTANT_INTERNAL_ADDRESS`, that is never published: the public address of the
service leads to another one. The secret is for the case that it is published by mistake.
"""

import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager, nullcontext
from secrets import compare_digest
from typing import Annotated
from uuid import UUID

import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from sqlalchemy.ext.asyncio import AsyncEngine

from assistant.auth import BearerCredentials
from assistant.consent import ConsentText
from assistant.endpoints import NO_STORE, Database, ShownText
from assistant.settings import InternalAccess
from assistant.text_index import NotIndexed, TaskText, refresh_indexes, store_texts

# Focus sends up to a million characters of texts, and one note of fifty thousand always fits.
MAX_BODY = 8 * 1024 * 1024


class TextIndex(BaseModel):
    id: Annotated[
        int, Field(description="Another one after the account has consented anew")
    ]
    owner_id: UUID


class TextIndexes(BaseModel):
    indexes: Annotated[
        list[TextIndex],
        Field(description="Of the accounts whose texts may be sent, and of no other"),
    ]


class SentText(BaseModel):
    """The text of one task or subtask as it is now."""

    model_config = ConfigDict(extra="forbid")

    task_id: UUID
    change: Annotated[
        int,
        Field(gt=0, description="A later text of the task has a greater number"),
    ]
    title: Annotated[str | None, Field(description="null for a deleted task")]
    note: str | None = None


class SentTexts(BaseModel):
    model_config = ConfigDict(extra="forbid")

    texts: Annotated[list[SentText], Field(max_length=200)]


def require_secret(request: Request, credentials: BearerCredentials) -> None:
    secret: SecretStr = request.app.state.secret
    given = credentials.credentials if credentials else ""
    if not compare_digest(given.encode(), secret.get_secret_value().encode()):
        raise HTTPException(401, "Invalid secret", headers=NO_STORE)


def create_internal_app(
    engine: AsyncEngine, secret: SecretStr, consent: ConsentText
) -> FastAPI:
    app = FastAPI(
        title="Steady Assistant for Focus",
        max_body_size=MAX_BODY,
        openapi_url=None,
        dependencies=[Depends(require_secret)],
    )
    app.state.database = engine
    app.state.secret = secret
    app.state.consent = consent

    @app.get("/text-indexes")
    async def list_text_indexes(database: Database, text: ShownText) -> TextIndexes:
        """The accounts whose texts to send. A new index is empty: it needs all the texts of its account."""
        async with database.begin() as db:
            return TextIndexes(
                indexes=[
                    TextIndex(id=index.id, owner_id=index.owner_id)
                    for index in await refresh_indexes(db, text)
                ]
            )

    @app.post("/text-indexes/{index}/texts", status_code=204)
    async def take_texts(index: int, sent: SentTexts, database: Database) -> None:
        """Take texts into an index; a repeated or a late one changes nothing. 404 when it is gone."""
        try:
            async with database.begin() as db:
                await store_texts(
                    db,
                    index,
                    [TaskText(**text.model_dump()) for text in sent.texts],
                )
        except NotIndexed as error:
            raise HTTPException(404, "Not found", headers=NO_STORE) from error

    return app


class _Server(uvicorn.Server):
    """Runs beside the public server in one process, which alone listens to the signals."""

    def capture_signals(self):
        return nullcontext()


@asynccontextmanager
async def internal_server(
    engine: AsyncEngine, access: InternalAccess | None, consent: ConsentText
) -> AsyncGenerator[None]:
    """Listens as long as the block runs; nowhere without `access`."""
    if access is None:
        yield
        return
    server = _Server(
        uvicorn.Config(
            create_internal_app(engine, access.secret, consent),
            host=access.host,
            port=access.port,
            timeout_graceful_shutdown=1,
            log_config=None,
            # Focus asks every few seconds.
            access_log=False,
        )
    )
    serving = asyncio.create_task(server.serve())
    try:
        yield
    finally:
        server.should_exit = True
        await serving
