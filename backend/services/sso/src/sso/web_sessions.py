import os
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.security import APIKeyCookie

from sso.sessions import (
    SESSION_LIFETIME,
    ErrorDetail,
    SignIn,
    Tokens,
    rotate_session,
    start_session,
)


def require_web_origin(origin: Annotated[str, Header()]) -> None:
    expected = os.environ.get("SSO_WEB_ORIGIN")
    if not expected or not expected.startswith("https://"):
        raise HTTPException(503, "Web sign-in is not configured")
    if origin != expected:
        raise HTTPException(403, "Untrusted request origin")


router = APIRouter(
    prefix="/web/sessions",
    dependencies=[Depends(require_web_origin)],
    responses={
        204: {
            "description": "Empty response. Sets the access and refresh cookies.",
            "headers": {
                "Set-Cookie": {
                    "description": "Two Secure, HttpOnly, SameSite=Strict cookies: __Host-steady_access and __Secure-steady_refresh.",
                    "schema": {"type": "string"},
                }
            },
        },
        401: {"model": ErrorDetail},
        403: {"model": ErrorDetail},
        422: {"model": ErrorDetail},
        503: {"model": ErrorDetail},
    },
)


def cookie_response(tokens: Tokens) -> Response:
    response = Response(status_code=204, headers={"Cache-Control": "no-store"})
    response.set_cookie(
        "__Host-steady_access",
        tokens.access_token,
        path="/",
        max_age=tokens.expires_in,
        secure=True,
        httponly=True,
        samesite="strict",
    )
    response.set_cookie(
        "__Secure-steady_refresh",
        tokens.refresh_token,
        path=os.environ.get("SSO_WEB_SESSION_PATH", "/api/sso/web/sessions"),
        max_age=int(SESSION_LIFETIME.total_seconds()),
        secure=True,
        httponly=True,
        samesite="strict",
    )
    return response


@router.post("", operation_id="webSignIn", status_code=204, response_class=Response)
def web_sign_in(form: SignIn, request: Request) -> Response:
    return cookie_response(start_session(form, request, "web"))


refresh_cookie = APIKeyCookie(
    name="__Secure-steady_refresh", scheme_name="WebRefreshCookie", auto_error=False
)


WebRefreshCookie = Annotated[str | None, Depends(refresh_cookie)]


@router.post(
    "/refresh",
    operation_id="webRefreshSession",
    status_code=204,
    response_class=Response,
)
def web_refresh(request: Request, refresh: WebRefreshCookie) -> Response:
    if not refresh:
        raise HTTPException(
            401, "Invalid refresh token", headers={"Cache-Control": "no-store"}
        )
    return cookie_response(rotate_session(refresh, request, "web"))
