"""Accounts made by their owners: registration, confirmation of the email, password reset."""

import asyncio
from collections.abc import Callable
from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import HTTPException, Request
from sqlalchemy import Engine, delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from sso.accounts.email_codes import (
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
from sso.accounts.service import (
    REGISTRATION_LIFETIME,
    hash_password,
    waiting_registration,
)
from sso.accounts.tables import Account, EmailCode, Registration
from sso.core.hashing import hashing
from sso.core.http import NO_STORE
from sso.mail.outbox import Outbox
from sso.mail.transports import Letter
from sso.registration.letters import (
    account_exists_letter,
    confirmation_letter,
    reset_letter,
)
from sso.registration.schemas import CodeRequest, NewAccount, RedeemedCode
from sso.sessions.tables import DeviceSession

# The apps wait a little longer than this for the answer.
DELIVERY_TIMEOUT = 8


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


async def send_registration(form: NewAccount, request: Request, outbox: Outbox) -> None:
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


def confirmation_code_letter(form: CodeRequest, request: Request) -> Letter | None:
    def compose(db: Session, id: UUID, code: str) -> tuple[Letter | None, bool]:
        registered = is_registered(db, form.email)
        confirmed = is_confirmed(db, form.email)
        if registered and not confirmed:
            return confirmation_letter(id, form.email, code), True
        return account_exists_letter(id, form.email) if registered else None, False

    return request_letter(request, form.email, "confirm_email", compose)


def reset_code_letter(form: CodeRequest, request: Request) -> Letter | None:
    def compose(db: Session, id: UUID, code: str) -> tuple[Letter | None, bool]:
        registered = is_registered(db, form.email)
        if is_confirmed(db, form.email) is not None or registered:
            return reset_letter(id, form.email, code), True
        return None, False

    return request_letter(request, form.email, "reset_password", compose)


async def set_password(form: RedeemedCode, request: Request, purpose: Purpose) -> None:
    # A wrong code is refused without hashing: the answer itself tells that it is wrong, and a
    # flood of guesses costs no more than a query.
    await run_in_threadpool(redeem, form, request, purpose)
    await hashing(request).run(redeem_with_password, form, request, purpose)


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
