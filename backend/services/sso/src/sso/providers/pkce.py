"""RFC 7636, S256: of an app before sso, and of sso before the provider."""

import base64
import hashlib
import hmac


def code_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def proves(verifier: str, challenge: str) -> bool:
    return hmac.compare_digest(code_challenge(verifier), challenge)
