"""Plain values out of the environment. What is made of them belongs to its feature; README lists the variables."""

from collections.abc import Mapping
from decimal import Decimal, InvalidOperation
from os import environ


def database_url() -> str:
    return environ["ASSISTANT_DATABASE_URL"]


def jwks_url() -> str | None:
    return environ.get("ASSISTANT_JWKS_URL")


def issuer() -> str | None:
    return environ.get("ASSISTANT_ISSUER")


def number(environ: Mapping[str, str], name: str, default: Decimal) -> Decimal:
    given = environ.get(name)
    try:
        value = Decimal(given) if given else default
    except InvalidOperation:
        value = Decimal("nan")
    if not value.is_finite() or value < 0:
        raise ValueError(f"{name} must be a number, not below zero")
    return value
