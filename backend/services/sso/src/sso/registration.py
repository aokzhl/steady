"""Accounts made by their owners: registration, confirmation of the email, password reset."""

import asyncio
import re
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import AfterValidator, BaseModel, Field, SecretStr
from sqlalchemy import Engine, delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from sso.accounts import (
    REGISTRATION_LIFETIME,
    hash_password,
    normalized_email,
    waiting_registration,
)
from sso.email_codes import (
    Purpose,
    TooManyAttempts,
    TooManyCodes,
    code_digest,
    forget_codes,
    forget_old_codes,
    lock_email,
    new_code,
    redeem_code,
    request_code,
)
from sso.hashing import hashing
from sso.letters import account_exists_letter, confirmation_letter, reset_letter
from sso.mail import Letter, Outbox
from sso.models import Account, DeviceSession, EmailCode, Registration
from sso.sessions import ErrorDetail

router = APIRouter()
NO_STORE = {"Cache-Control": "no-store"}
# The apps wait a little longer than this for the answer.
DELIVERY_TIMEOUT = 8

ATOM = r"[a-z0-9!#$%&'*+/=?^_`{|}~-]+"
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
ADDRESS = re.compile(
    rf"(?=.{{1,64}}@){ATOM}(?:\.{ATOM})*@(?:{LABEL}\.)+(?=[a-z]){LABEL}"
)


def plain_address(value: str) -> str:
    """One ASCII address: nothing in it may start a second recipient or a header."""
    email = normalized_email(value)
    if len(email) > 254 or not ADDRESS.fullmatch(email):
        raise ValueError("Expected an email address")
    return email


EmailAddress = Annotated[str, Field(max_length=320), AfterValidator(plain_address)]
NewPassword = Annotated[SecretStr, Field(min_length=8, max_length=1024)]


class NewAccount(BaseModel):
    email: EmailAddress
    password: NewPassword


class CodeRequest(BaseModel):
    email: EmailAddress


class RedeemedCode(BaseModel):
    email: EmailAddress
    code: SecretStr = Field(min_length=6, max_length=6)
    password: NewPassword


async def outbox(request: Request) -> Outbox:
    ready = request.app.state.outbox
    if ready is None:
        raise HTTPException(503, "Mail unavailable", headers=NO_STORE)
    return ready


OutboxDependency = Annotated[Outbox, Depends(outbox)]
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


def is_confirmed(db: Session, email: str) -> bool | None:
    return db.scalar(select(Account.confirmed).where(Account.email == email))


def is_registered(db: Session, email: str) -> bool:
    return waiting_registration(db, email, datetime.now(UTC)) is not None


def forget_old_registrations(db: Session, now: datetime) -> None:
    outdated = (
        select(Registration.email)
        .where(Registration.requested_at <= now - REGISTRATION_LIFETIME)
        .limit(100)
        .with_for_update(skip_locked=True)
    )
    db.execute(
        delete(Registration).where(Registration.email.in_(outdated)),
        execution_options={"synchronize_session": False},
    )


def request_letter(
    request: Request,
    email: str,
    purpose: Purpose,
    compose: Callable[[Session, UUID, str], tuple[Letter | None, bool]],
) -> Letter | None:
    """
    Commits a code request under the limits of the email, then returns its letter to send.
    `compose` gets a new code and tells whether its letter carries it. Every email takes the same
    statements, so the time of an answer does not tell which emails are known.
    """
    engine: Engine = request.app.state.database
    try:
        with Session(engine) as db, db.begin():
            lock_email(db, email)
            now = datetime.now(UTC)
            code_request = request_code(db, email, purpose, now)
            code = new_code()
            digest = code_digest(request.app.state.code_key, code_request, code)
            letter, carries_code = compose(db, code_request.id, code)
            code_request.digest = digest if carries_code else None
            db.add(code_request)
            # Last, as nothing after it waits for a row another request may hold.
            forget_old_codes(db, now)
            forget_old_registrations(db, now)
    except TooManyCodes as error:
        raise HTTPException(
            429,
            "Too many requests",
            headers={**NO_STORE, "Retry-After": str(error.retry_after)},
        ) from None
    return letter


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
    letter = await hashing(request).run(registration_letter, form, request)
    # Every registration sends a letter, so its failure does not tell whether an account exists.
    delivery = asyncio.wrap_future(outbox.send(letter))
    try:
        delivered = await asyncio.wait_for(delivery, DELIVERY_TIMEOUT)
    except TimeoutError:
        delivered = False
    if not delivered:
        await run_in_threadpool(mark_undelivered, request, letter.id)
        raise HTTPException(503, "Mail unavailable", headers=NO_STORE)
    return Response(status_code=202, headers=NO_STORE)


def registration_letter(form: NewAccount, request: Request) -> Letter:
    password_hash = hash_password(form.password.get_secret_value())

    def compose(db: Session, id: UUID, code: str) -> tuple[Letter, bool]:
        stored = {"password_hash": password_hash, "requested_at": datetime.now(UTC)}
        db.execute(
            insert(Registration)
            .values(email=form.email, **stored)
            .on_conflict_do_update(index_elements=[Registration.email], set_=stored)
        )
        if is_confirmed(db, form.email):
            return account_exists_letter(id, form.email), False
        return confirmation_letter(id, form.email, code), True

    letter = request_letter(request, form.email, "confirm_email", compose)
    assert letter is not None
    return letter


def mark_undelivered(request: Request, letter_id: UUID) -> None:
    """The next code need not wait, and the one nobody was told about cannot be guessed."""
    engine: Engine = request.app.state.database
    with engine.begin() as connection:
        connection.execute(
            update(EmailCode)
            .where(EmailCode.id == letter_id)
            .values(undelivered=True, digest=None)
        )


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

    def compose(db: Session, id: UUID, code: str) -> tuple[Letter | None, bool]:
        registered = is_registered(db, form.email)
        confirmed = is_confirmed(db, form.email)
        if registered and not confirmed:
            return confirmation_letter(id, form.email, code), True
        return account_exists_letter(id, form.email) if registered else None, False

    return answer_before_sending(
        outbox, request_letter(request, form.email, "confirm_email", compose)
    )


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

    def compose(db: Session, id: UUID, code: str) -> tuple[Letter | None, bool]:
        registered = is_registered(db, form.email)
        if is_confirmed(db, form.email) is not None or registered:
            return reset_letter(id, form.email, code), True
        return None, False

    return answer_before_sending(
        outbox, request_letter(request, form.email, "reset_password", compose)
    )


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
    return await set_password(form, request, "confirm_email")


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
    return await set_password(form, request, "reset_password")


async def set_password(
    form: RedeemedCode, request: Request, purpose: Purpose
) -> Response:
    # A wrong code is refused without hashing: the answer itself tells that it is wrong, and a
    # flood of guesses costs no more than a query.
    await run_in_threadpool(redeem, form, request, purpose)
    await hashing(request).run(redeem_with_password, form, request, purpose)
    return Response(status_code=204, headers=NO_STORE)


def redeem_with_password(form: RedeemedCode, request: Request, purpose: Purpose):
    # Hash before the transaction, which would hold a connection and the email meanwhile.
    redeem(form, request, purpose, hash_password(form.password.get_secret_value()))


def redeem(
    form: RedeemedCode,
    request: Request,
    purpose: Purpose,
    password_hash: str | None = None,
) -> None:
    """Refuses a wrong code. A right one is spent only together with the password."""
    engine: Engine = request.app.state.database
    with Session(engine) as db, db.begin():
        lock_email(db, form.email)
        try:
            redeemed = redeem_code(
                db,
                request.app.state.code_key,
                form.email,
                purpose,
                form.code.get_secret_value(),
                datetime.now(UTC),
            )
        except TooManyAttempts:
            raise HTTPException(429, "Too many attempts", headers=NO_STORE) from None
        if redeemed and password_hash:
            own_account(db, form.email, password_hash)
    # Commit the failed attempt before signaling the refusal to the caller.
    if not redeemed:
        raise HTTPException(400, "Wrong or expired code", headers=NO_STORE)


def own_account(db: Session, email: str, password_hash: str) -> None:
    """The account of the person who has just proved that the email is theirs."""
    account = db.scalar(select(Account).where(Account.email == email).with_for_update())
    if account is None:
        db.add(
            Account(
                id=uuid4(), email=email, password_hash=password_hash, confirmed=True
            )
        )
    else:
        account.password_hash = password_hash
        account.confirmed = True
        # A sign-in with the old password cannot add a session behind this: it checks the
        # password again under the lock of the account.
        db.execute(delete(DeviceSession).where(DeviceSession.account_id == account.id))
    db.execute(delete(Registration).where(Registration.email == email))
    forget_codes(db, email)
