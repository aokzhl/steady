import logging
from asyncio import CancelledError, create_task, sleep, to_thread
from collections.abc import AsyncGenerator
from contextlib import suppress
from dataclasses import dataclass
from http.client import HTTPException as HTTPClientError
from threading import Lock
from time import monotonic
from traceback import format_tb
from typing import Annotated
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import Request as URLRequest
from urllib.request import build_opener
from uuid import UUID

import jwt
from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from focus.core import settings
from focus.core.http import ErrorDetail, NoRedirect

router = APIRouter()
bearer = HTTPBearer(auto_error=False)
log = logging.getLogger(__name__)

UPDATE_EVERY = 300.0
PAUSES = (15.0, 60.0, UPDATE_EVERY)
"""Seconds before the next update after one has failed unexpectedly once, twice and so on. The keys are not asked
for twice within ten seconds, so a shorter one would do nothing."""


BearerCredentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]


class SigningKeys:
    def __init__(self, url: str):
        if urlsplit(url).scheme != "https":
            raise ValueError("FOCUS_JWKS_URL requires HTTPS")
        self.url = url
        self.keys: dict[str, jwt.PyJWK] | None = None
        self.lock = Lock()
        self.last_attempt = float("-inf")
        self.http = build_opener(NoRedirect())

    def refresh(self) -> None:
        with self.lock:
            now = monotonic()
            if now - self.last_attempt < 10:
                return
            self.last_attempt = now
            try:
                with self.http.open(URLRequest(self.url), timeout=3) as response:
                    payload = response.read(65537)
                if len(payload) > 65536:
                    raise ValueError("JWKS too large")
                keys = jwt.PyJWKSet.from_json(payload.decode()).keys
                self.keys = {
                    key.key_id: key
                    for key in keys
                    if key.key_id
                    and key.key_type == "RSA"
                    and key.public_key_use in (None, "sig")
                    and key.algorithm_name == "RS256"
                }
            except (
                URLError,
                HTTPClientError,
                OSError,
                ValueError,
                jwt.PyJWTError,
                KeyError,
                TypeError,
            ):
                log.warning("Could not update Focus verification keys")

    def get(self, kid: str) -> jwt.PyJWK | None:
        if self.keys is None or kid not in self.keys:
            self.refresh()
        if self.keys is None:
            raise HTTPException(503, "Identity provider unavailable")
        return self.keys.get(kid)


@dataclass(frozen=True)
class TokenIssuer:
    """sso: whose tokens Focus takes."""

    name: str
    """Every token names it."""
    keys: SigningKeys


def configured_issuer() -> TokenIssuer | None:
    """Without the address of the keys Focus starts, but takes no tokens. Wrong settings stop the start."""
    url, name = settings.jwks_url(), settings.issuer() or ""
    if not url:
        return None
    if not name.startswith("https://"):
        raise ValueError("FOCUS_ISSUER requires HTTPS")
    return TokenIssuer(name, SigningKeys(url))


async def update_keys(keys: SigningKeys) -> None:
    failures = 0
    while True:
        try:
            await to_thread(keys.refresh)
            pause, failures = UPDATE_EVERY, 0
        except Exception as error:  # No error may end the updates.
            # Without its text, which may quote what has come.
            frames = "".join(format_tb(error.__traceback__))
            log.error(
                "The update of the keys of sso failed: %s\n%s",
                type(error).__name__,
                frames,
            )
            pause = PAUSES[min(failures, len(PAUSES) - 1)]
            failures += 1
        await sleep(pause)


async def shared_issuer() -> AsyncGenerator[TokenIssuer | None]:
    """Its keys are updated without requests too: a key that sso has withdrawn is not taken any more."""
    issuer = configured_issuer()
    if issuer is None:
        yield None
        return
    updating = create_task(update_keys(issuer.keys))
    try:
        yield issuer
    finally:
        updating.cancel()
        with suppress(CancelledError):
            await updating


IssuerDependency = Annotated[
    TokenIssuer | None, Depends(shared_issuer, scope="lifespan")
]


class Account(BaseModel):
    id: UUID
    email: str


def denied() -> HTTPException:
    return HTTPException(
        401,
        "Invalid access token",
        headers={"WWW-Authenticate": "Bearer", "Cache-Control": "no-store"},
    )


def verified_account(issuer: TokenIssuer | None, token: str) -> Account:
    """The account of a current `steady-focus` access token; 401 for any other token."""
    if issuer is None:
        raise HTTPException(503, "Identity provider unavailable")
    try:
        header = jwt.get_unverified_header(token)
        kid = header.get("kid")
        if (
            header.get("typ") != "at+jwt"
            or header.get("alg") != "RS256"
            or not isinstance(kid, str)
        ):
            raise denied()
        key = issuer.keys.get(kid)
        if key is None:
            raise denied()
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            issuer=issuer.name,
            audience="steady-focus",
            options={"require": ["exp", "iat", "sub", "iss", "aud", "email"]},
        )
        return Account(id=claims["sub"], email=claims["email"])
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError) as error:
        raise denied() from error


def bearer_account(issuer: IssuerDependency, credentials: BearerCredentials) -> Account:
    """The account of the Bearer access token."""
    if not credentials:
        raise denied()
    return verified_account(issuer, credentials.credentials)


@router.get(
    "/account",
    operation_id="getCurrentAccount",
    response_model=Account,
    responses={
        401: {"model": ErrorDetail, "description": "Missing or invalid access token"},
        503: {"model": ErrorDetail, "description": "Identity provider unavailable"},
    },
)
def account(
    response: Response, current: Annotated[Account, Depends(bearer_account)]
) -> Account:
    response.headers["Cache-Control"] = "no-store"
    return current
