from typing import Any

from fastapi import APIRouter, Depends, Response
from starlette.background import BackgroundTask

from sso.core.database import EngineDependency
from sso.core.hashing import HashingDependency
from sso.core.http import NO_STORE, ErrorDetail
from sso.mail.dependencies import OutboxDependency, outbox
from sso.mail.outbox import Outbox
from sso.mail.transports import Letter
from sso.registration.dependencies import CodeKeyDependency
from sso.registration.schemas import (
    CodeRequest,
    NewAccount,
    NewPasswordByCode,
    RedeemedCode,
)
from sso.registration.service import (
    request_confirmation_code,
    request_reset_code,
    send_registration,
    set_password,
)
from sso.sessions.router import no_session

router = APIRouter()
unavailable: dict[int | str, dict[str, Any]] = {
    503: {
        "model": ErrorDetail,
        "description": "Mail is off or failed, or sso is too busy.",
    }
}
code_requested: dict[int | str, dict[str, Any]] = {
    202: {"description": "The same answer whether or not the email has an account."},
    422: {"model": ErrorDetail},
    429: {
        "model": ErrorDetail,
        "description": "Requested again too soon or too often.",
        "headers": {
            "Retry-After": {
                "description": "Seconds until the next code.",
                "required": True,
                "schema": {"type": "integer"},
            }
        },
    },
    **unavailable,
}
code_redeemed: dict[int | str, dict[str, Any]] = {
    400: {"model": ErrorDetail, "description": "Wrong or expired code."},
    422: {"model": ErrorDetail},
    429: {"model": ErrorDetail, "description": "The code ran out of attempts."},
    **unavailable,
}


@router.post(
    "/accounts",
    operation_id="register",
    status_code=202,
    response_class=Response,
    responses=code_requested,
)
async def register(
    form: NewAccount,
    engine: EngineDependency,
    code_key: CodeKeyDependency,
    hashing: HashingDependency,
    outbox: OutboxDependency,
) -> Response:
    """
    Send a code to a new email. The owner of an existing account gets a letter saying so, and
    nothing changes for the account.
    """
    await send_registration(form, engine, code_key, hashing, outbox)
    return Response(status_code=202, headers=NO_STORE)


@router.post(
    "/accounts/confirmation/code",
    operation_id="resendConfirmationCode",
    status_code=202,
    response_class=Response,
    responses=code_requested,
)
def resend_confirmation_code(
    form: CodeRequest,
    engine: EngineDependency,
    code_key: CodeKeyDependency,
    outbox: OutboxDependency,
) -> Response:
    """Send a new code for the email of an unfinished registration."""
    letter = request_confirmation_code(form, engine, code_key)
    return answer_before_sending(outbox, letter)


@router.post(
    "/password-resets",
    operation_id="requestPasswordReset",
    status_code=202,
    response_class=Response,
    responses=code_requested,
)
def request_password_reset(
    form: CodeRequest,
    engine: EngineDependency,
    code_key: CodeKeyDependency,
    outbox: OutboxDependency,
) -> Response:
    """Send a code that lets the owner of the email set a new password."""
    letter = request_reset_code(form, engine, code_key)
    return answer_before_sending(outbox, letter)


def answer_before_sending(outbox: Outbox, letter: Letter | None) -> Response:
    # An unknown email gets no letter. Waiting for the mail service, or passing on its failure,
    # would show which emails are known.
    sending = BackgroundTask(outbox.send, letter) if letter else None
    return Response(status_code=202, headers=NO_STORE, background=sending)


@router.post(
    "/accounts/confirmation",
    operation_id="confirmEmail",
    status_code=204,
    response_class=Response,
    responses=code_redeemed,
    dependencies=[Depends(outbox)],
)
async def confirm_email(
    form: RedeemedCode,
    engine: EngineDependency,
    code_key: CodeKeyDependency,
    hashing: HashingDependency,
) -> Response:
    """
    Finish a registration. The account gets the password given here: someone else may have
    registered the email in between with a password of their own.
    """
    await set_password(form, "confirm_email", engine, code_key, hashing)
    return Response(status_code=204, headers=NO_STORE)


@router.post(
    "/password-resets/confirmation",
    operation_id="resetPassword",
    status_code=204,
    response_class=Response,
    responses={**code_redeemed, **no_session},
    dependencies=[Depends(outbox)],
)
async def reset_password(
    form: NewPasswordByCode,
    engine: EngineDependency,
    code_key: CodeKeyDependency,
    hashing: HashingDependency,
) -> Response:
    """
    Set a new password, confirm the email and close every device session of the account, except the
    one whose refresh token is given.
    """
    await set_password(form, "reset_password", engine, code_key, hashing)
    return Response(status_code=204, headers=NO_STORE)
