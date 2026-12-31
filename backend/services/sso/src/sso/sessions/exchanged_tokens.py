"""Tokens of the same account for the other services, in exchange for its access token."""

from datetime import UTC, datetime

import jwt
from fastapi import HTTPException

from sso.core.signing import Signer, published_keys, required_signer
from sso.sessions.schemas import ACCESS_LIFETIME

FOCUS_AUDIENCE = "steady-focus"
SYNC_AUDIENCE = "steady-sync"
ASSISTANT_AUDIENCE = "steady-assistant"


def verified_access(signer: Signer | None, authorization: str | None) -> dict:
    denied = HTTPException(
        401, "Invalid access token", headers={"Cache-Control": "no-store"}
    )
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise denied
    try:
        header = jwt.get_unverified_header(token)
        if header.get("typ") != "at+jwt" or header.get("alg") != "RS256":
            raise denied
        signer = required_signer(signer)
        key = next(
            k for k in published_keys(signer.key).keys if k.kid == header.get("kid")
        )
        return jwt.decode(
            token,
            jwt.PyJWK.from_dict(key.model_dump(), algorithm="RS256").key,
            algorithms=["RS256"],
            audience=FOCUS_AUDIENCE,
            issuer=signer.issuer,
            options={"require": ["exp", "iat", "sub", "iss", "aud"]},
        )
    except (jwt.PyJWTError, StopIteration) as error:
        raise denied from error


def exchanged_token(
    signer: Signer | None, authorization: str | None, audience: str, token_type: str
) -> tuple[str, int]:
    """A token of the same account for another service, and the seconds it lasts."""
    access = verified_access(signer, authorization)
    signer = required_signer(signer)
    now = datetime.now(UTC)
    # It never outlives the access token that bought it.
    expires = min(int(access["exp"]), int((now + ACCESS_LIFETIME).timestamp()))
    token = jwt.encode(
        {
            "iss": signer.issuer,
            "sub": access["sub"],
            "aud": audience,
            "iat": now,
            "exp": expires,
        },
        signer.key.private,
        algorithm="RS256",
        headers={"kid": signer.key.kid, "typ": token_type},
    )
    return token, max(expires - int(now.timestamp()), 0)
