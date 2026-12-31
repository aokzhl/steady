from typing import Any

from fastapi import APIRouter, Depends, Request, Response
from starlette.background import BackgroundTask

from sso.core.http import NO_STORE, ErrorDetail
from sso.mail.dependencies import OutboxDependency, outbox
from sso.mail.outbox import Outbox
from sso.mail.transports import Letter
from sso.registration.schemas import CodeRequest, NewAccount, RedeemedCode
from sso.registration.service import (
    request_confirmation_code,
    request_reset_code,
    send_registration,
    set_password,
)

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
    form: NewAccount, request: Request, outbox: OutboxDependency
) -> Response:
    """
    Send a code to a new email. The owner of an existing account gets a letter saying so, and
    nothing changes for the account.
    """
    await send_registration(form, request, outbox)
    return Response(status_code=202, headers=NO_STORE)


@router.post(
    "/accounts/confirmation/code",
    operation_id="resendConfirmationCode",
    status_code=202,
    response_class=Response,
    responses=code_requested,
)
def resend_confirmation_code(
    form: CodeRequest, request: Request, outbox: OutboxDependency
) -> Response:
    """Send a new code for the email of an unfinished registration."""
    return answer_before_sending(outbox, request_confirmation_code(form, request))


@router.post(
    "/password-resets",
    operation_id="requestPasswordReset",
    status_code=202,
    response_class=Response,
    responses=code_requested,
)
def request_password_reset(
    form: CodeRequest, request: Request, outbox: OutboxDependency
) -> Response:
    """Send a code that lets the owner of the email set a new password."""
    return answer_before_sending(outbox, request_reset_code(form, request))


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
async def confirm_email(form: RedeemedCode, request: Request) -> Response:
    """
    Finish a registration. The account gets the password given here: someone else may have
    registered the email in between with a password of their own.
    """
    await set_password(form, request, "confirm_email")
    return Response(status_code=204, headers=NO_STORE)


@router.post(
    "/password-resets/confirmation",
    operation_id="resetPassword",
    status_code=204,
    response_class=Response,
    responses=code_redeemed,
    dependencies=[Depends(outbox)],
)
async def reset_password(form: RedeemedCode, request: Request) -> Response:
    """Set a new password, confirm the email and close every device session of the account."""
    await set_password(form, request, "reset_password")
    return Response(status_code=204, headers=NO_STORE)
