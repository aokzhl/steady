"""What the owner of the service sets: the models, the limits and the way in for Focus. README lists the variables."""

from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import SecretStr

from assistant.chat_model import ChatModel
from assistant.consent import ConsentText, consent_to
from assistant.embedder import Embedder, ScriptedEmbedder
from assistant.openrouter import OpenRouterEmbedder, openrouter_model
from assistant.scripted_model import scripted_model

EMBEDDING_MODEL = "cohere/embed-5-fast"
"""The right one of some fifty Russian notes was among its first five for each of 78 questions (ADR-0016)."""


PROVIDERS = {
    "amazon-bedrock": "Amazon",
    "azure": "Microsoft",
    "cohere": "Cohere",
    "deepinfra": "DeepInfra",
    "featherless": "Featherless",
    "google-vertex": "Google",
    "mistral": "Mistral",
    "openai": "OpenAI",
}
"""Who may get the data, by their names in OpenRouter, and what the consent calls them. Another one is added here."""


@dataclass(frozen=True)
class Providers:
    """The only ones the requests go to, whatever others OpenRouter has for the model."""

    chat: tuple[str, ...]
    fallback: tuple[str, ...]
    search: tuple[str, ...]

    @property
    def consent(self) -> ConsentText:
        """It names the ones of the second model also while there is none, and in an order that does not tell which
        is the first, so that nobody is asked again when the models change places."""
        return consent_to(
            sorted({PROVIDERS[each] for each in (*self.chat, *self.fallback)}),
            [PROVIDERS[each] for each in self.search],
        )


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


def _providers(environ: Mapping[str, str], name: str, default: str) -> tuple[str, ...]:
    given = (environ.get(name) or default).split(",")
    providers = tuple(dict.fromkeys(each.strip() for each in given))
    if not PROVIDERS.keys() >= set(providers):
        raise ValueError(f"{name} must be some of {', '.join(PROVIDERS)}")
    return providers


def providers_from(environ: Mapping[str, str]) -> Providers:
    return Providers(
        _providers(environ, "ASSISTANT_CHAT_PROVIDERS", "mistral"),
        _providers(environ, "ASSISTANT_FALLBACK_PROVIDERS", "cohere"),
        _providers(environ, "ASSISTANT_EMBEDDING_PROVIDERS", "cohere"),
    )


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
        _number(environ, "ASSISTANT_MAX_INPUT_PRICE_USD", Decimal(1)),
        _number(environ, "ASSISTANT_MAX_OUTPUT_PRICE_USD", Decimal(5)),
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
        _number(environ, "ASSISTANT_MAX_EMBEDDING_PRICE_USD", Decimal("0.2")),
        providers_from(environ).search,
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
