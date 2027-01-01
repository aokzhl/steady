from typing import Annotated, Any

from fastapi import APIRouter, Header, Response

from sso.core.database import EngineDependency
from sso.core.hashing import HashingDependency
from sso.core.http import ErrorDetail
from sso.core.signing import (
    SignerDependency,
    SigningKeys,
    published_keys,
    required_signer,
)
from sso.sessions.exchanged_tokens import (
    ASSISTANT_AUDIENCE,
    SYNC_AUDIENCE,
    exchanged_token,
)
from sso.sessions.schemas import (
    AssistantToken,
    EmailNotConfirmedDetail,
    NativeRefresh,
    SessionEndedDetail,
    SignIn,
    SyncToken,
    Tokens,
)
from sso.sessions.service import end_session, rotate_session, start_session

router = APIRouter()

# Of the changes of an account that ask for its session.
no_session: dict[int | str, dict[str, Any]] = {
    401: {
        "model": SessionEndedDetail,
        "description": "The refresh token is not the present one of a live session of the account.",
    }
}


@router.get(
    "/.well-known/jwks.json",
    operation_id="getSigningKeys",
    responses={503: {"model": ErrorDetail}},
)
def signing_keys(signer: SignerDependency) -> SigningKeys:
    return published_keys(required_signer(signer).key)


@router.post(
    "/sessions",
    operation_id="signIn",
    responses={
        401: {"model": ErrorDetail},
        403: {
            "model": EmailNotConfirmedDetail,
            "description": "The password is right, the email is not confirmed yet.",
        },
        422: {"model": ErrorDetail},
        503: {"model": ErrorDetail},
    },
)
async def sign_in(
    form: SignIn,
    response: Response,
    signer: SignerDependency,
    engine: EngineDependency,
    hashing: HashingDependency,
) -> Tokens:
    response.headers["Cache-Control"] = "no-store"
    return await hashing.run(start_session, form, engine, signer)


@router.post(
    "/sessions/refresh",
    operation_id="refreshNativeSession",
    responses={
        401: {"model": ErrorDetail},
        422: {"model": ErrorDetail},
        503: {"model": ErrorDetail},
    },
)
def native_refresh(
    form: NativeRefresh,
    response: Response,
    signer: SignerDependency,
    engine: EngineDependency,
) -> Tokens:
    response.headers["Cache-Control"] = "no-store"
    return rotate_session(form.refresh_token.get_secret_value(), engine, signer)


@router.post(
    "/sessions/logout",
    operation_id="logoutNativeSession",
    status_code=204,
    response_class=Response,
    responses={
        204: {
            "description": "The presented token cannot renew a native session.",
            "headers": {
                "Cache-Control": {"required": True, "schema": {"const": "no-store"}}
            },
        },
        422: {"model": ErrorDetail},
    },
)
def native_logout(form: NativeRefresh, engine: EngineDependency) -> Response:
    """Revoke one native session using its current or any previously spent refresh token."""
    end_session(form.refresh_token.get_secret_value(), engine)
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.post(
    "/sync-tokens",
    operation_id="issueSyncToken",
    responses={401: {"model": ErrorDetail}, 503: {"model": ErrorDetail}},
)
def issue_sync_token(
    response: Response,
    signer: SignerDependency,
    authorization: Annotated[str | None, Header()] = None,
) -> SyncToken:
    """Exchange a current Focus access token for a PowerSync token of the same account."""
    response.headers["Cache-Control"] = "no-store"
    token, expires_in = exchanged_token(signer, authorization, SYNC_AUDIENCE, "JWT")
    return SyncToken(token=token, expires_in=expires_in)


@router.post(
    "/assistant-tokens",
    operation_id="issueAssistantToken",
    responses={401: {"model": ErrorDetail}, 503: {"model": ErrorDetail}},
)
def issue_assistant_token(
    response: Response,
    signer: SignerDependency,
    authorization: Annotated[str | None, Header()] = None,
) -> AssistantToken:
    """Exchange a current Focus access token for a token of the same account for the Assistant."""
    response.headers["Cache-Control"] = "no-store"
    token, expires_in = exchanged_token(
        signer, authorization, ASSISTANT_AUDIENCE, "at+jwt"
    )
    return AssistantToken(token=token, expires_in=expires_in)
