import os
from collections.abc import AsyncGenerator
from typing import Annotated

from fastapi import Depends

from assistant.core.database import Database
from assistant.llm.dependencies import ConfiguredChatModel, ConfiguredEmbedder
from assistant.spending.limits import Limits, limits_from
from assistant.spending.service import Spending


def configured_limits() -> Limits:
    return limits_from(os.environ)


async def shared_spending(
    engine: Database,
    _: ConfiguredEmbedder,
    chat_model: ConfiguredChatModel,
    limits: Annotated[Limits, Depends(configured_limits, scope="lifespan")],
) -> AsyncGenerator[Spending]:
    """It pays for the requests to both models, so neither closes before the last cost is written down."""
    spending = Spending(engine, chat_model, limits)
    try:
        yield spending
    finally:
        await spending.shut_down()


SpendingService = Annotated[Spending, Depends(shared_spending, scope="lifespan")]
