"""Accounts made by their owners: registration, confirmation of the email, password reset."""

import asyncio
from collections.abc import Callable
from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException, Request
from sqlalchemy import Engine
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from sso.accounts.email_codes import (
    Purpose,
    TooManyAttempts,
    TooManyCodes,
    forget_old_codes,
    lock_email,
    new_code,
    redeem_code,
    request_code,
    store_code,
    void_undelivered_code,
)
from sso.accounts.service import (
    end_registration,
    forget_old_registrations,
    hash_password,
    is_confirmed,
    own_account,
    store_registration,
    waiting_registration,
)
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
from sso.sessions.service import close_sessions

# The apps wait a little longer than this for the answer.
DELIVERY_TIMEOUT = 8


def is_registered(db: Session, email: str) -> bool:
    return waiting_registration(db, email, datetime.now(UTC)) is not None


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
            letter, carries_code = compose(db, code_request.id, code)
            store_code(
                db, request.app.state.code_key, code_request, code, sent=carries_code
            )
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
        store_registration(db, form.email, password_hash, datetime.now(UTC))
        if is_confirmed(db, form.email):
            return account_exists_letter(id, form.email), False
        return confirmation_letter(id, form.email, code), True

    letter = request_letter(request, form.email, "confirm_email", compose)
    assert letter is not None
    return letter


def mark_undelivered(request: Request, letter_id: UUID) -> None:
    engine: Engine = request.app.state.database
    with engine.begin() as connection:
        void_undelivered_code(connection, letter_id)


def request_confirmation_code(form: CodeRequest, request: Request) -> Letter | None:
    def compose(db: Session, id: UUID, code: str) -> tuple[Letter | None, bool]:
        registered = is_registered(db, form.email)
        confirmed = is_confirmed(db, form.email)
        if registered and not confirmed:
            return confirmation_letter(id, form.email, code), True
        return account_exists_letter(id, form.email) if registered else None, False

    return request_letter(request, form.email, "confirm_email", compose)


def request_reset_code(form: CodeRequest, request: Request) -> Letter | None:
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
            existing_account = own_account(db, form.email, password_hash)
            if existing_account:
                close_sessions(db, existing_account)
            end_registration(db, form.email)
    # Commit the failed attempt before signaling the refusal to the caller.
    if not redeemed:
        raise HTTPException(400, "Wrong or expired code", headers=NO_STORE)
