import logging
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
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import APIKeyCookie, HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

router = APIRouter()
bearer = HTTPBearer(auto_error=False)
access_cookie = APIKeyCookie(
    name="__Host-steady_access", scheme_name="WebAccessCookie", auto_error=False
)
log = logging.getLogger(__name__)


BearerCredentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
WebAccessCookie = Annotated[str | None, Depends(access_cookie)]


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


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


class Account(BaseModel):
    id: UUID
    email: str


class ErrorDetail(BaseModel):
    detail: str


def denied() -> HTTPException:
    return HTTPException(
        401,
        "Invalid access token",
        headers={"WWW-Authenticate": "Bearer", "Cache-Control": "no-store"},
    )


def verified_account(request: Request, token: str) -> Account:
    """The account of a current `steady-focus` access token; 401 for any other token."""
    keys: SigningKeys | None = request.app.state.signing_keys
    if keys is None:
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
        key = keys.get(kid)
        if key is None:
            raise denied()
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            issuer=request.app.state.issuer,
            audience="steady-focus",
            options={"require": ["exp", "iat", "sub", "iss", "aud", "email"]},
        )
        return Account(id=claims["sub"], email=claims["email"])
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError) as error:
        raise denied() from error


def bearer_account(request: Request, credentials: BearerCredentials) -> Account:
    """Native clients only: the account of the Bearer access token."""
    if not credentials:
        raise denied()
    return verified_account(request, credentials.credentials)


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
    request: Request,
    response: Response,
    credentials: BearerCredentials,
    cookie: WebAccessCookie,
) -> Account:
    if "Authorization" in request.headers:
        if not credentials or cookie:
            raise denied()
        token = credentials.credentials
    elif cookie:
        token = cookie
    else:
        raise denied()
    result = verified_account(request, token)
    response.headers["Cache-Control"] = "no-store"
    return result
