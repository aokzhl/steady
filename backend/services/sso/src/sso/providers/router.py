from typing import Annotated, Any
from uuid import UUID

from anyio import to_thread
from fastapi import APIRouter, BackgroundTasks, Header, HTTPException, Response
from fastapi.responses import RedirectResponse

from sso.core.database import EngineDependency
from sso.core.http import NO_STORE, ErrorDetail
from sso.core.signing import SignerDependency, required_signer
from sso.mail.outbox import Outbox
from sso.mail.transports import Letter
from sso.providers import browser, methods, service
from sso.providers.apps import return_address
from sso.providers.dependencies import (
    OptionalOutboxDependency,
    ProviderRequestsDependency,
    Providers,
    ProvidersDependency,
)
from sso.providers.pages import back_to_app_page, unknown_sign_in_page
from sso.providers.provider import Provider, ProviderName
from sso.providers.results import Result
from sso.providers.schemas import (
    AppRequest,
    CurrentSession,
    EmailCode,
    InvalidSignInDetail,
    LinkRequest,
    MailUnavailableDetail,
    PendingLink,
    PendingSignIn,
    ProviderUnavailableDetail,
    RefusalDetail,
    ReturnedCode,
    SignInMethods,
    SignInOutcome,
    StartedSignIn,
    TooManyAttemptsDetail,
    TooManyCodesDetail,
    WrongCodeDetail,
)
from sso.registration.dependencies import CodeKeyDependency
from sso.registration.router import code_requested
from sso.sessions.exchanged_tokens import verified_access
from sso.sessions.router import no_session

router = APIRouter()

Responses = dict[int | str, dict[str, Any]]

not_set_up: Responses = {
    503: {
        "model": ProviderUnavailableDetail,
        "description": "Sign-in through the provider is not set up. No browser is needed.",
    }
}
not_this_sign_in: Responses = {
    400: {
        "model": InvalidSignInDetail,
        "description": "The sign-in is unknown, used, out of date or of another app. Start again.",
    },
    422: {"model": ErrorDetail},
}
ended: Responses = {
    409: {
        "model": RefusalDetail,
        "description": "The sign-in has ended, and nothing has changed. Start again.",
    }
}
no_key: Responses = {503: {"model": ErrorDetail}}


def required_provider(providers: Providers, name: ProviderName) -> Provider:
    provider = providers.get(name)
    if provider is None:
        raise HTTPException(503, "provider_unavailable", headers=NO_STORE)
    return provider


def send_afterwards(
    tasks: BackgroundTasks, outbox: Outbox | None, letter: Letter | None
) -> None:
    """What is done stays done without its letter. The outbox logs a failure."""
    if letter and outbox:
        tasks.add_task(outbox.send, letter)


def answered(
    result: Result,
    response: Response,
    tasks: BackgroundTasks,
    outbox: Outbox | None,
) -> SignInOutcome:
    send_afterwards(tasks, outbox, result.letter)
    if isinstance(result.outcome, str):
        raise HTTPException(409, result.outcome, headers=NO_STORE)
    response.headers.update(NO_STORE)
    return result.outcome


@router.post(
    "/sign-in/{provider}/start",
    operation_id="startProviderSignIn",
    responses={422: {"model": ErrorDetail}, **not_set_up},
)
def start_sign_in(
    provider: ProviderName,
    form: AppRequest,
    response: Response,
    providers: ProvidersDependency,
    engine: EngineDependency,
) -> StartedSignIn:
    """
    Start a sign-in and get the page of the provider for the browser. The browser returns to the
    address of the app, `app.steady.desktop:/sign-in?code=…` on the Mac and
    `app.steady.mobile:/sign-in?code=…` on a phone, also after a refusal or a failure.
    """
    response.headers.update(NO_STORE)
    return browser.start_sign_in(required_provider(providers, provider), form, engine)


# For the provider and the browser, not for the apps.
@router.get("/sign-in/{provider}/callback", include_in_schema=False)
async def provider_callback(
    provider: ProviderName,
    providers: ProvidersDependency,
    requests: ProviderRequestsDependency,
    engine: EngineDependency,
    state: str = "",
    code: str | None = None,
    error: str | None = None,
) -> Response:
    asked = required_provider(providers, provider)

    def take_back() -> browser.AppReturn | None:
        return browser.take_back(asked, engine, state=state, code=code, error=error)

    # On threads of their own: a provider that hangs must not hold up the rest of sso.
    returned = await to_thread.run_sync(take_back, limiter=requests)
    if returned is None:
        return unknown_sign_in_page()
    address = return_address(returned.app, returned.code)
    if returned.app == "mac":
        return back_to_app_page(address)
    return RedirectResponse(
        address, 303, headers={**NO_STORE, "Referrer-Policy": "no-referrer"}
    )


@router.post(
    "/sign-in/result",
    operation_id="redeemSignInCode",
    responses={**not_this_sign_in, **ended, **no_key},
)
def redeem_sign_in_code(
    form: ReturnedCode,
    response: Response,
    tasks: BackgroundTasks,
    signer: SignerDependency,
    engine: EngineDependency,
    outbox: OptionalOutboxDependency,
) -> SignInOutcome:
    """Exchange the code the browser has brought for what the sign-in or the linking came to."""
    result = service.redeem(form, engine, required_signer(signer))
    return answered(result, response, tasks, outbox)


@router.post(
    "/sign-in/email-code",
    operation_id="requestSignInEmailCode",
    status_code=202,
    response_class=Response,
    responses={
        202: {"description": "The mail service has taken the letter."},
        **not_this_sign_in,
        429: {**code_requested[429], "model": TooManyCodesDetail},
        503: {
            "model": MailUnavailableDetail,
            "description": "The letter was not sent. Another can be asked for at once.",
        },
    },
)
async def request_email_code(
    form: PendingSignIn,
    engine: EngineDependency,
    code_key: CodeKeyDependency,
    outbox: OptionalOutboxDependency,
) -> Response:
    """Send a code to the email of the sign-in, the first one or a new one."""
    await service.send_email_code(form, engine, code_key, outbox)
    return Response(status_code=202, headers=NO_STORE)


@router.post(
    "/sign-in/email-code/confirmation",
    operation_id="confirmSignInEmail",
    responses={
        **not_this_sign_in,
        400: {
            "model": WrongCodeDetail,
            "description": "The code from the letter is wrong or expired, or the sign-in is over.",
        },
        **ended,
        429: {
            "model": TooManyAttemptsDetail,
            "description": "The code ran out of attempts.",
        },
        **no_key,
    },
)
def confirm_sign_in_email(
    form: EmailCode,
    response: Response,
    tasks: BackgroundTasks,
    signer: SignerDependency,
    engine: EngineDependency,
    code_key: CodeKeyDependency,
    outbox: OptionalOutboxDependency,
) -> SignInOutcome:
    """Prove the email of the sign-in with the code from the letter."""
    result = service.confirm_email(form, engine, code_key, required_signer(signer))
    return answered(result, response, tasks, outbox)


@router.post(
    "/sign-in/account",
    operation_id="createAccountFromSignIn",
    responses={**not_this_sign_in, **ended, **no_key},
)
def create_account(
    form: PendingSignIn,
    response: Response,
    tasks: BackgroundTasks,
    signer: SignerDependency,
    engine: EngineDependency,
    outbox: OptionalOutboxDependency,
) -> SignInOutcome:
    """
    Create an account without a password, once the person has chosen to. If one has appeared in the
    meantime, the person signs in to it.
    """
    result = service.create_account(form, engine, required_signer(signer))
    return answered(result, response, tasks, outbox)


@router.get(
    "/account/sign-in-methods",
    operation_id="getSignInMethods",
    responses={
        401: {"model": ErrorDetail, "description": "The access token is not valid."},
        503: {"model": ErrorDetail},
    },
)
def get_sign_in_methods(
    response: Response,
    signer: SignerDependency,
    engine: EngineDependency,
    authorization: Annotated[str | None, Header()] = None,
) -> SignInMethods:
    """How the account of a current access token can be entered."""
    access = verified_access(signer, authorization)
    response.headers.update(NO_STORE)
    return methods.sign_in_methods(UUID(access["sub"]), engine)


@router.post(
    "/account/sign-in-methods",
    operation_id="linkPendingSignIn",
    status_code=204,
    response_class=Response,
    responses={**not_this_sign_in, **no_session, **ended},
)
def link_pending_sign_in(
    form: PendingLink,
    tasks: BackgroundTasks,
    engine: EngineDependency,
    outbox: OptionalOutboxDependency,
) -> Response:
    """Link the provider of a pending sign-in to the account the person has entered otherwise."""
    result = service.link_pending(form, engine)
    answered(result, Response(), tasks, outbox)
    return Response(status_code=204, headers=NO_STORE)


@router.post(
    "/account/sign-in-methods/{provider}/start",
    operation_id="startProviderLinking",
    responses={422: {"model": ErrorDetail}, **no_session, **not_set_up},
)
def start_linking(
    provider: ProviderName,
    form: LinkRequest,
    response: Response,
    providers: ProvidersDependency,
    engine: EngineDependency,
) -> StartedSignIn:
    """Start linking the provider to the account of this session. Goes on as a sign-in does."""
    response.headers.update(NO_STORE)
    return browser.start_linking(required_provider(providers, provider), form, engine)


@router.post(
    "/account/sign-in-methods/{provider}/removal",
    operation_id="unlinkProvider",
    status_code=204,
    response_class=Response,
    responses={422: {"model": ErrorDetail}, **no_session, **ended},
)
def unlink_provider(
    provider: ProviderName,
    form: CurrentSession,
    tasks: BackgroundTasks,
    engine: EngineDependency,
    outbox: OptionalOutboxDependency,
) -> Response:
    """Unlink the provider and close every other session. The last way to sign in stays."""
    send_afterwards(tasks, outbox, methods.unlink(provider, form, engine))
    return Response(status_code=204, headers=NO_STORE)
