"""Tokens of the same account for the other services, in exchange for its access token."""

from datetime import UTC, datetime

import jwt
from fastapi import HTTPException, Request

from sso.core.signing import published_keys, signer
from sso.sessions.schemas import ACCESS_LIFETIME

FOCUS_AUDIENCE = "steady-focus"
SYNC_AUDIENCE = "steady-sync"
ASSISTANT_AUDIENCE = "steady-assistant"


def verified_access(request: Request, authorization: str | None) -> dict:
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
        key = next(
            k
            for k in published_keys(signer(request)).keys
            if k.kid == header.get("kid")
        )
        return jwt.decode(
            token,
            jwt.PyJWK.from_dict(key.model_dump(), algorithm="RS256").key,
            algorithms=["RS256"],
            audience=FOCUS_AUDIENCE,
            issuer=request.app.state.issuer,
            options={"require": ["exp", "iat", "sub", "iss", "aud"]},
        )
    except (jwt.PyJWTError, StopIteration) as error:
        raise denied from error


def exchanged_token(
    request: Request, authorization: str | None, audience: str, token_type: str
) -> tuple[str, int]:
    """A token of the same account for another service, and the seconds it lasts."""
    access = verified_access(request, authorization)
    key = signer(request)
    now = datetime.now(UTC)
    # It never outlives the access token that bought it.
    expires = min(int(access["exp"]), int((now + ACCESS_LIFETIME).timestamp()))
    token = jwt.encode(
        {
            "iss": request.app.state.issuer,
            "sub": access["sub"],
            "aud": audience,
            "iat": now,
            "exp": expires,
        },
        key.private,
        algorithm="RS256",
        headers={"kid": key.kid, "typ": token_type},
    )
    return token, max(expires - int(now.timestamp()), 0)
