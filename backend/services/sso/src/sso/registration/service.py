"""Accounts made by their owners: registration, confirmation of the email, password reset."""

import asyncio
from collections.abc import Callable
from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import Engine
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from sso.accounts.email_codes import (
    Purpose,
    TooManyAttempts,
    TooManyCodes,
    forget_old_codes,
    lock_email,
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
    is_registered,
    own_account,
    store_registration,
)
from sso.core.hashing import HashingRequests
from sso.core.http import NO_STORE
from sso.mail.outbox import Outbox
from sso.mail.transports import Letter
from sso.registration.letters import (
    account_exists_letter,
    confirmation_letter,
    reset_letter,
)
from sso.registration.schemas import (
    CodeRequest,
    NewAccount,
    NewPasswordByCode,
    RedeemedCode,
)
from sso.sessions.service import (
    close_other_sessions,
    close_sessions,
    lock_current_session,
    session_ended,
)

# The apps wait a little longer than this for the answer.
DELIVERY_TIMEOUT = 8


# `compose` gets the digits of a new code and tells whether its letter carries them.
type Compose[L: Letter | None] = Callable[[Session, UUID, str], tuple[L, bool]]


def add_code_request[L: Letter | None](
    db: Session, email: str, purpose: Purpose, compose: Compose[L], code_key: bytes
) -> L:
    """
    Adds a code request under the limits of the email, or raises `TooManyCodes`. Returns its letter,
    to send after the commit. Every email takes the same statements, so the time of an answer does
    not tell which emails are known.
    """
    lock_email(db, email)
    now = datetime.now(UTC)
    code = request_code(db, email, purpose, now)
    letter, carries_code = compose(db, code.id, code.digits)
    store_code(db, code_key, code, sent=carries_code)
    # Last, as nothing after it waits for a row another request may hold.
    forget_old_codes(db, now)
    forget_old_registrations(db, now)
    return letter


def request_letter[L: Letter | None](
    email: str, purpose: Purpose, compose: Compose[L], engine: Engine, code_key: bytes
) -> L:
    try:
        with Session(engine) as db, db.begin():
            return add_code_request(db, email, purpose, compose, code_key)
    except TooManyCodes as error:
        raise HTTPException(
            429,
            "Too many requests",
            headers={**NO_STORE, "Retry-After": str(error.retry_after)},
        ) from None


async def send_registration(
    form: NewAccount,
    engine: Engine,
    code_key: bytes,
    hashing: HashingRequests,
    outbox: Outbox,
) -> None:
    letter = await hashing.run(registration_letter, form, engine, code_key)
    # Every registration sends a letter, so its failure does not tell whether an account exists.
    if not await delivered(letter, engine, outbox):
        raise HTTPException(503, "Mail unavailable", headers=NO_STORE)


async def delivered(letter: Letter, engine: Engine, outbox: Outbox) -> bool:
    """Waits until the mail service takes the letter of a code. A code it did not take is void."""
    delivery = asyncio.wrap_future(outbox.send(letter))
    try:
        taken = await asyncio.wait_for(delivery, DELIVERY_TIMEOUT)
    except TimeoutError:
        taken = False
    if not taken:
        await run_in_threadpool(mark_undelivered, engine, letter.id)
    return taken


def registration_letter(form: NewAccount, engine: Engine, code_key: bytes) -> Letter:
    password_hash = hash_password(form.password.get_secret_value())

    def compose(db: Session, id: UUID, digits: str) -> tuple[Letter, bool]:
        store_registration(db, form.email, password_hash, datetime.now(UTC))
        if is_confirmed(db, form.email):
            return account_exists_letter(id, form.email), False
        return confirmation_letter(id, form.email, digits), True

    return request_letter(form.email, "confirm_email", compose, engine, code_key)


def mark_undelivered(engine: Engine, letter_id: UUID) -> None:
    with engine.begin() as connection:
        void_undelivered_code(connection, letter_id)


def request_confirmation_code(
    form: CodeRequest, engine: Engine, code_key: bytes
) -> Letter | None:
    def compose(db: Session, id: UUID, digits: str) -> tuple[Letter | None, bool]:
        registered = is_registered(db, form.email, datetime.now(UTC))
        confirmed = is_confirmed(db, form.email)
        if registered and not confirmed:
            return confirmation_letter(id, form.email, digits), True
        return account_exists_letter(id, form.email) if registered else None, False

    return request_letter(form.email, "confirm_email", compose, engine, code_key)


def request_reset_code(
    form: CodeRequest, engine: Engine, code_key: bytes
) -> Letter | None:
    def compose(db: Session, id: UUID, digits: str) -> tuple[Letter | None, bool]:
        registered = is_registered(db, form.email, datetime.now(UTC))
        if is_confirmed(db, form.email) is not None or registered:
            return reset_letter(id, form.email, digits), True
        return None, False

    return request_letter(form.email, "reset_password", compose, engine, code_key)


async def set_password(
    form: RedeemedCode,
    purpose: Purpose,
    engine: Engine,
    code_key: bytes,
    hashing: HashingRequests,
) -> None:
    # A wrong code is refused without hashing: the answer itself tells that it is wrong, and a
    # flood of guesses costs no more than a query.
    await run_in_threadpool(redeem, form, purpose, engine, code_key)
    await hashing.run(redeem_with_password, form, purpose, engine, code_key)


def redeem_with_password(
    form: RedeemedCode, purpose: Purpose, engine: Engine, code_key: bytes
) -> None:
    # Hash before the transaction, which would hold a connection and the email meanwhile.
    password_hash = hash_password(form.password.get_secret_value())
    redeem(form, purpose, engine, code_key, password_hash)


def redeem(
    form: RedeemedCode,
    purpose: Purpose,
    engine: Engine,
    code_key: bytes,
    password_hash: str | None = None,
) -> None:
    """Refuses a wrong code. A right one is spent only together with the password."""
    with Session(engine) as db, db.begin():
        lock_email(db, form.email)
        try:
            redeemed = redeem_code(
                db,
                code_key,
                form.email,
                purpose,
                form.code.get_secret_value(),
                datetime.now(UTC),
            )
        except TooManyAttempts:
            raise HTTPException(429, "Too many attempts", headers=NO_STORE) from None
        if redeemed and password_hash:
            existing_account = own_account(db, form.email, password_hash)
            if isinstance(form, NewPasswordByCode) and form.refresh_token:
                # From the settings: the person stays signed in here, and nowhere else.
                token = form.refresh_token.get_secret_value()
                current = lock_current_session(db, token, datetime.now(UTC))
                if current.account.id != existing_account:
                    raise session_ended()
                close_other_sessions(db, current)
            elif existing_account:
                close_sessions(db, existing_account)
            end_registration(db, form.email)
    # Commit the failed attempt before signaling the refusal to the caller.
    if not redeemed:
        raise HTTPException(400, "Wrong or expired code", headers=NO_STORE)
