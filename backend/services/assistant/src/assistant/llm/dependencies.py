"""The models that the settings name, or the ones without a key."""

import os
from collections.abc import AsyncGenerator, Mapping
from decimal import Decimal
from typing import Annotated

from fastapi import Depends
from pydantic import SecretStr

from assistant.consent.providers import providers_from
from assistant.core.settings import number
from assistant.llm.chat_model import ChatModel
from assistant.llm.embedder import Embedder, ScriptedEmbedder
from assistant.llm.openrouter import OpenRouterEmbedder, openrouter_model
from assistant.llm.scripted_model import scripted_model

EMBEDDING_MODEL = "cohere/embed-5-fast"
"""The right one of some fifty Russian notes was among its first five for each of 78 questions (ADR-0016)."""


def _thinks(environ: Mapping[str, str]) -> bool:
    given = environ.get("ASSISTANT_CHAT_THINKING") or "low"
    if given not in ("none", "low"):
        raise ValueError("ASSISTANT_CHAT_THINKING must be none or low")
    return given == "low"


def chat_model_from(environ: Mapping[str, str]) -> ChatModel:
    """The model that `ASSISTANT_CHAT_MODEL` names, by its id in OpenRouter; without one, the scripted model.

    `ASSISTANT_FALLBACK_MODEL` answers when it cannot; without that one it is alone.
    """
    name = environ.get("ASSISTANT_CHAT_MODEL")
    if not name:
        return ChatModel(scripted_model())
    key = environ.get("ASSISTANT_OPENROUTER_API_KEY")
    if not key:
        raise ValueError("ASSISTANT_CHAT_MODEL requires ASSISTANT_OPENROUTER_API_KEY")
    fallback = environ.get("ASSISTANT_FALLBACK_MODEL") or None
    providers = providers_from(environ)
    return openrouter_model(
        name,
        SecretStr(key),
        number(environ, "ASSISTANT_MAX_INPUT_PRICE_USD", Decimal(1)),
        number(environ, "ASSISTANT_MAX_OUTPUT_PRICE_USD", Decimal(5)),
        providers=[*providers.chat, *(providers.fallback if fallback else ())],
        thinks=_thinks(environ),
        fallback=fallback,
    )


def embedder_from(environ: Mapping[str, str]) -> Embedder:
    """The model that `ASSISTANT_EMBEDDING_MODEL` names; the scripted one beside the scripted model of the chat."""
    key = environ.get("ASSISTANT_OPENROUTER_API_KEY")
    if not environ.get("ASSISTANT_CHAT_MODEL") or not key:
        return ScriptedEmbedder()
    return OpenRouterEmbedder(
        environ.get("ASSISTANT_EMBEDDING_MODEL") or EMBEDDING_MODEL,
        SecretStr(key),
        number(environ, "ASSISTANT_MAX_EMBEDDING_PRICE_USD", Decimal("0.2")),
        providers_from(environ).search,
    )


async def shared_chat_model() -> AsyncGenerator[ChatModel]:
    model = chat_model_from(os.environ)
    try:
        yield model
    finally:
        if model.billing:
            await model.billing.close()


ConfiguredChatModel = Annotated[ChatModel, Depends(shared_chat_model, scope="lifespan")]


async def shared_embedder() -> AsyncGenerator[Embedder]:
    embedder = embedder_from(os.environ)
    try:
        yield embedder
    finally:
        await embedder.close()


ConfiguredEmbedder = Annotated[Embedder, Depends(shared_embedder, scope="lifespan")]
