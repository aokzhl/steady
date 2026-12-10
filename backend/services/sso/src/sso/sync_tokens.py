from datetime import UTC, datetime
from typing import Annotated

import jwt
from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import BaseModel

from sso.sessions import ACCESS_LIFETIME, ErrorDetail, signer, signing_keys

router = APIRouter()
FOCUS_AUDIENCE = "steady-focus"
SYNC_AUDIENCE = "steady-sync"


class SyncToken(BaseModel):
    token: str
    expires_in: int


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
        key = next(k for k in signing_keys(request).keys if k.kid == header.get("kid"))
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


@router.post(
    "/sync-tokens",
    operation_id="issueSyncToken",
    responses={401: {"model": ErrorDetail}, 503: {"model": ErrorDetail}},
)
def issue_sync_token(
    request: Request,
    response: Response,
    authorization: Annotated[str | None, Header()] = None,
) -> SyncToken:
    """Exchange a current Focus access token for a PowerSync token of the same account."""
    response.headers["Cache-Control"] = "no-store"
    access = verified_access(request, authorization)
    key = signer(request)
    now = datetime.now(UTC)
    # The sync token never outlives the access token that bought it.
    expires = min(int(access["exp"]), int((now + ACCESS_LIFETIME).timestamp()))
    token = jwt.encode(
        {
            "iss": request.app.state.issuer,
            "sub": access["sub"],
            "aud": SYNC_AUDIENCE,
            "iat": now,
            "exp": expires,
        },
        key.private,
        algorithm="RS256",
        headers={"kid": key.kid, "typ": "JWT"},
    )
    return SyncToken(token=token, expires_in=max(expires - int(now.timestamp()), 0))
