"""What the owner of the service sets: the model of the chat and the limits. README lists the variables."""

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import SecretStr

from assistant.chat_model import ChatModel
from assistant.openrouter import openrouter_model
from assistant.scripted_model import scripted_model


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


def _is_on_this_machine(issuer: str | None) -> bool:
    host = urlsplit(issuer or "").hostname or ""
    return host in ("localhost", "127.0.0.1", "::1") or host.endswith(".test")


def chat_model_from(environ: Mapping[str, str]) -> ChatModel:
    """The model that `ASSISTANT_CHAT_MODEL` names, by its id in OpenRouter; without one, the scripted model."""
    name = environ.get("ASSISTANT_CHAT_MODEL")
    if not name:
        return ChatModel(scripted_model())
    key = environ.get("ASSISTANT_OPENROUTER_API_KEY")
    if not key:
        raise ValueError("ASSISTANT_CHAT_MODEL requires ASSISTANT_OPENROUTER_API_KEY")
    # Nobody is asked for consent yet, and anyone with an account gets in. #335 brings both and drops this.
    if not _is_on_this_machine(environ.get("ASSISTANT_ISSUER")):
        raise ValueError(
            "ASSISTANT_CHAT_MODEL requires an ASSISTANT_ISSUER on this machine until there is consent (#335)"
        )
    return openrouter_model(
        name,
        SecretStr(key),
        _number(environ, "ASSISTANT_MAX_INPUT_PRICE_USD", Decimal(1)),
        _number(environ, "ASSISTANT_MAX_OUTPUT_PRICE_USD", Decimal(5)),
    )
