"""What Focus reads from its environment, except the Assistant, whose client names its own settings."""

from os import environ


def database_url() -> str:
    return environ["FOCUS_DATABASE_URL"]


def jwks_url() -> str | None:
    """Where sso publishes the keys of the access tokens."""
    return environ.get("FOCUS_JWKS_URL")


def issuer() -> str | None:
    return environ.get("FOCUS_ISSUER")
