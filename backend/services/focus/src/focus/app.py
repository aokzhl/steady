from fastapi import Depends, FastAPI

from focus.assistant_texts.changed_texts import keep_changed_texts
from focus.assistant_texts.dependencies import text_sending
from focus.core.auth import router as auth_router
from focus.core.auth import shared_issuer
from focus.core.database import shared_engine
from focus.core.health import router as health_router
from focus.task_changes.router import task_changes_router
from focus.task_changes.synced_table import SyncedTable
from focus.task_changes.tables import TASK_TABLES


def create_app(tables: tuple[SyncedTable, ...] = TASK_TABLES) -> FastAPI:
    app = FastAPI(
        title="Steady Focus",
        version="0.1.0",
        # The order of the start, and the stop goes back through it: wrong settings stop the start before a
        # text is sent, and the sending ends before the database closes. No route asks for the sending.
        dependencies=[
            Depends(shared_engine, scope="lifespan"),
            Depends(shared_issuer, scope="lifespan"),
            Depends(text_sending, scope="lifespan"),
        ],
    )

    app.include_router(auth_router)
    app.include_router(task_changes_router(tables, keep_changed_texts))
    app.include_router(health_router)
    return app
