"""The secrets that carry a sign-in from step to step."""

import base64
import hashlib
import hmac
import secrets


def new_secret() -> str:
    """256 random bits. Also fits RFC 7636 as a `code_verifier`."""
    return secrets.token_urlsafe(32)


def digest(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def code_challenge(verifier: str) -> str:
    """RFC 7636, S256: of an app before sso, and of sso before the provider."""
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def proves(verifier: str, challenge: str) -> bool:
    return hmac.compare_digest(code_challenge(verifier), challenge)
