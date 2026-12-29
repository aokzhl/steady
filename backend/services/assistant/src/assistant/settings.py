"""What the owner of the service sets: the models, the limits and the way in for Focus. README lists the variables."""

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import SecretStr

from assistant.chat_model import ChatModel
from assistant.embedder import Embedder, ScriptedEmbedder
from assistant.openrouter import OpenRouterEmbedder, openrouter_model
from assistant.scripted_model import scripted_model

EMBEDDING_MODEL = "cohere/embed-5-fast"
"""Found the right one of fifty Russian notes for every one of 78 questions among the first five, and in a third of
the time of the next best."""


@dataclass(frozen=True)
class Limits:
    daily_messages: int = 50
    """Of one person."""
    monthly_budget: Decimal = Decimal(20)
    """Of the whole service, in dollars."""
    time_zone: str = "Asia/Almaty"
    """Where days and months begin."""


def _number(environ: Mapping[str, str], name: str, default: Decimal) -> Decimal:
    given = environ.get(name)
    try:
        number = Decimal(given) if given else default
    except InvalidOperation:
        number = Decimal("nan")
    if not number.is_finite() or number < 0:
        raise ValueError(f"{name} must be a number, not below zero")
    return number


def limits_from(environ: Mapping[str, str]) -> Limits:
    default = Limits()
    messages = _number(
        environ, "ASSISTANT_DAILY_MESSAGES", Decimal(default.daily_messages)
    )
    if messages != int(messages):
        raise ValueError("ASSISTANT_DAILY_MESSAGES must be a whole number")
    time_zone = environ.get("ASSISTANT_TIME_ZONE") or default.time_zone
    try:
        ZoneInfo(time_zone)
    except (ZoneInfoNotFoundError, ValueError, OSError) as error:
        raise ValueError(
            "ASSISTANT_TIME_ZONE must be a name such as Asia/Almaty"
        ) from error
    return Limits(
        daily_messages=int(messages),
        monthly_budget=_number(
            environ, "ASSISTANT_MONTHLY_BUDGET_USD", default.monthly_budget
        ),
        time_zone=time_zone,
    )


def chat_model_from(environ: Mapping[str, str]) -> ChatModel:
    """The model that `ASSISTANT_CHAT_MODEL` names, by its id in OpenRouter; without one, the scripted model."""
    name = environ.get("ASSISTANT_CHAT_MODEL")
    if not name:
        return ChatModel(scripted_model())
    key = environ.get("ASSISTANT_OPENROUTER_API_KEY")
    if not key:
        raise ValueError("ASSISTANT_CHAT_MODEL requires ASSISTANT_OPENROUTER_API_KEY")
    return openrouter_model(
        name,
        SecretStr(key),
        _number(environ, "ASSISTANT_MAX_INPUT_PRICE_USD", Decimal(1)),
        _number(environ, "ASSISTANT_MAX_OUTPUT_PRICE_USD", Decimal(5)),
    )


def embedder_from(environ: Mapping[str, str]) -> Embedder:
    """The model that `ASSISTANT_EMBEDDING_MODEL` names; the scripted one beside the scripted model of the chat."""
    key = environ.get("ASSISTANT_OPENROUTER_API_KEY")
    if not environ.get("ASSISTANT_CHAT_MODEL") or not key:
        return ScriptedEmbedder()
    return OpenRouterEmbedder(
        environ.get("ASSISTANT_EMBEDDING_MODEL") or EMBEDDING_MODEL,
        SecretStr(key),
        _number(environ, "ASSISTANT_MAX_EMBEDDING_PRICE_USD", Decimal("0.2")),
    )


@dataclass(frozen=True)
class InternalAccess:
    """Where Focus hands over the texts of the tasks, and the secret both of them know."""

    host: str
    port: int
    secret: SecretStr


def internal_access_from(environ: Mapping[str, str]) -> InternalAccess | None:
    """None without `ASSISTANT_INTERNAL_SECRET`: then nobody can hand anything over."""
    secret = environ.get("ASSISTANT_INTERNAL_SECRET")
    if not secret:
        return None
    address = environ.get("ASSISTANT_INTERNAL_ADDRESS") or "0.0.0.0:8001"
    host, _, port = address.rpartition(":")
    if not host or not port.isdecimal():
        raise ValueError("ASSISTANT_INTERNAL_ADDRESS must be such as 0.0.0.0:8001")
    return InternalAccess(host, int(port), SecretStr(secret))
