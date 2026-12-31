import logging
from asyncio import sleep, to_thread
from http.client import HTTPException as HTTPClientError
from threading import Lock
from time import monotonic
from typing import Annotated
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener
from urllib.request import Request as URLRequest
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from assistant.core import settings

AUDIENCE = "steady-assistant"
bearer = HTTPBearer(auto_error=False)
log = logging.getLogger(__name__)


BearerCredentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class SigningKeys:
    """The keys that sso, which names itself `issuer` in its tokens, signs them with."""

    def __init__(self, url: str, issuer: str):
        if urlsplit(url).scheme != "https":
            raise ValueError("ASSISTANT_JWKS_URL requires HTTPS")
        self.url = url
        self.issuer = issuer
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
                log.warning("Could not update Assistant verification keys")

    def get(self, kid: str) -> jwt.PyJWK | None:
        if self.keys is None or kid not in self.keys:
            self.refresh()
        if self.keys is None:
            raise HTTPException(503, "Identity provider unavailable")
        return self.keys.get(kid)

    async def tend(self) -> None:
        """Keep them current: a retired key has to go also when nobody asks for another one."""
        while True:
            await to_thread(self.refresh)
            await sleep(300)


def configured_keys() -> SigningKeys | None:
    """Without the address of the keys the service starts, but accepts nobody. Wrong settings stop the start."""
    url = settings.jwks_url()
    if not url:
        return None
    issuer = settings.issuer() or ""
    if not issuer.startswith("https://"):
        raise ValueError("ASSISTANT_ISSUER requires HTTPS")
    return SigningKeys(url, issuer)


KeysOfSso = Annotated[SigningKeys | None, Depends(configured_keys, scope="lifespan")]


def denied() -> HTTPException:
    return HTTPException(
        401,
        "Invalid access token",
        headers={"WWW-Authenticate": "Bearer", "Cache-Control": "no-store"},
    )


def verified_owner(keys: KeysOfSso, credentials: BearerCredentials) -> UUID:
    """The account of a current `steady-assistant` token; 401 for any other token of sso.

    Not `async`: it may fetch the keys of sso, so FastAPI runs it in a thread.
    """
    if not credentials:
        raise denied()
    if keys is None:
        raise HTTPException(503, "Identity provider unavailable")
    token = credentials.credentials
    try:
        header = jwt.get_unverified_header(token)
        kid = header.get("kid")
        if (
            header.get("typ") != "at+jwt"
            or header.get("alg") != "RS256"
            or not isinstance(kid, str)
        ):
            raise denied()
        key = keys.get(kid)
        if key is None:
            raise denied()
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            issuer=keys.issuer,
            audience=AUDIENCE,
            options={"require": ["exp", "iat", "sub", "iss", "aud"]},
        )
        return UUID(claims["sub"])
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError) as error:
        raise denied() from error


Owner = Annotated[UUID, Depends(verified_owner)]
