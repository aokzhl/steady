"""What sso reads from its environment, except mail, whose transport names its own settings."""

from os import environ


def database_url() -> str:
    return environ["SSO_DATABASE_URL"]


def issuer() -> str | None:
    return environ.get("SSO_ISSUER")


def signing_key_file() -> str | None:
    return environ.get("SSO_SIGNING_KEY_FILE")


def signing_key_pem() -> str | None:
    """Hosts without secret files, such as Railway, pass the PEM itself."""
    return environ.get("SSO_SIGNING_KEY")


def google_client_id() -> str:
    return environ.get("SSO_GOOGLE_CLIENT_ID", "").strip()


def google_client_secret() -> str:
    return environ.get("SSO_GOOGLE_CLIENT_SECRET", "").strip()


def google_stand_in() -> str:
    """The address of `tests/google_stand_in.py`, for the tests and the stand."""
    return environ.get("SSO_GOOGLE_STAND_IN", "").strip()


def additional_keys_file() -> str | None:
    """The next or previous PUBLIC keys, which operators can publish during a rollover."""
    return environ.get("SSO_ADDITIONAL_JWKS_FILE")
