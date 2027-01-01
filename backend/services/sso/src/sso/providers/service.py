"""
One sign-in through a provider, from the code in the app to the tokens. The rules are in
docs/adr/0017-google-and-apple-sign-in.md.

Every step first locks the person of the provider, then the email, so the steps of one person never
meet. After them come the account and its session, in the order of registration and of the reset of a
password. Closing a session also deletes a linking it has started, so a linking is locked after both.
"""

from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import Engine
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from sso.accounts.email_codes import (
    TooManyAttempts,
    TooManyCodes,
    forget_codes,
    lock_email,
    redeem_code,
)
from sso.accounts.service import (
    KnownAccount,
    create_account_without_password,
    lock_account,
    take_account,
)
from sso.core.http import NO_STORE
from sso.core.signing import Signer
from sso.mail.outbox import Outbox
from sso.mail.transports import Letter
from sso.providers import repository
from sso.providers.letters import sign_in_code_letter
from sso.providers.methods import link
from sso.providers.proofs import digest, new_secret, proves
from sso.providers.provider import TITLES
from sso.providers.results import Result, invalid_sign_in, refused
from sso.providers.schemas import (
    AccountMissing,
    EmailCode,
    EmailCodeRequired,
    Linked,
    PendingLink,
    PendingSignIn,
    ReturnedCode,
    SignedIn,
)
from sso.providers.tables import ProviderSignIn
from sso.registration.service import add_code_request, delivered
from sso.sessions.service import lock_current_session, lock_session, open_session

# Time to choose, to wait for a letter, or to recall the password of another account.
PENDING_LIFETIME = timedelta(minutes=30)


def redeem(form: ReturnedCode, engine: Engine, signer: Signer) -> Result:
    """
    The code works once, and only with the secret of the app that has started the sign-in. Another
    app that has caught the code does not spend it either.
    """
    code = digest(form.code.get_secret_value())
    now = datetime.now(UTC)
    with Session(engine) as db, db.begin():
        found = repository.find_sign_in(db, "returned", code, now)
        if found is None or not proves(
            form.code_verifier.get_secret_value(), found.code_challenge
        ):
            raise invalid_sign_in()
        lock_person(db, found)
        session = lock_session(db, found.session_id, now) if found.session_id else None
        sign_in = repository.lock_sign_in(db, "returned", code, now)
        if sign_in is None or (sign_in.session_id and session is None):
            raise invalid_sign_in()
        if sign_in.refusal:
            result = Result(sign_in.refusal)
        elif session:
            result = link(db, sign_in, session.account, now)
        else:
            pending = new_secret()
            sign_in.step = "pending"
            sign_in.digest = digest(pending)
            sign_in.expires_at = now + PENDING_LIFETIME
            result = settle(db, sign_in, pending, signer, now)
        end_if_done(db, sign_in, result)
    return result


def lock_person(db: Session, sign_in: ProviderSignIn) -> None:
    """Two sign-ins of one person go one after the other, and so do those of one email."""
    if sign_in.subject:
        repository.lock_subject(db, sign_in.provider, sign_in.subject)
    if sign_in.email:
        lock_email(db, sign_in.email)


def settle(
    db: Session,
    sign_in: ProviderSignIn,
    pending: str,
    signer: Signer,
    now: datetime,
    *,
    create: bool = False,
) -> Result:
    """
    Where the person of the provider belongs: the table of the specification. The caller holds the
    locks of the person and of the sign-in.
    """
    account = linked_account(db, sign_in)
    if account:
        return signed_in(db, signer, account, now)
    email = sign_in.email
    if email is None:
        return Result("email_unusable")
    expires_in = int((sign_in.expires_at - now).total_seconds())
    if not sign_in.email_proved:
        # The same whether or not the email has an account: nobody has looked.
        return Result(
            EmailCodeRequired(pending=pending, email=email, expires_in=expires_in)
        )
    account = take_account(db, email)
    if account:
        linked = link(db, sign_in, account, now)
        if not isinstance(linked.outcome, Linked):
            return linked
        return signed_in(db, signer, account, now, linked.letter, linked=True)
    if not create:
        return Result(
            AccountMissing(pending=pending, email=email, expires_in=expires_in)
        )
    account = create_account_without_password(db, email)
    # The link refers to the account, and the two features do not know of each other's tables.
    db.flush()
    link(db, sign_in, account, now)
    # No letter: the person has just done it, and the account has had no other way in.
    return signed_in(db, signer, account, now)


def signed_in(
    db: Session,
    signer: Signer,
    account: KnownAccount,
    now: datetime,
    letter: Letter | None = None,
    *,
    linked: bool = False,
) -> Result:
    tokens = open_session(db, signer, account, now)
    return Result(SignedIn(tokens=tokens, linked=linked), letter)


def linked_account(db: Session, sign_in: ProviderSignIn) -> KnownAccount | None:
    """The account the person already signs in to, whatever email they have there now. Locked."""
    assert sign_in.subject
    person = (sign_in.provider, sign_in.subject)
    account_id = repository.account_of_subject(db, *person)
    if account_id is None:
        return None
    account = lock_account(db, account_id)
    # It may have been unlinked before the lock.
    if repository.account_of_subject(db, *person) != account_id:
        return None
    if sign_in.email:
        repository.set_link_email(db, *person, sign_in.email)
    return account


def end_if_done(db: Session, sign_in: ProviderSignIn, result: Result) -> None:
    if not isinstance(result.outcome, AccountMissing | EmailCodeRequired):
        repository.delete_sign_in(db, sign_in)


# What the person does next in the app


def lock_pending(db: Session, form: PendingSignIn, now: datetime) -> ProviderSignIn:
    secret = digest(form.pending.get_secret_value())
    found = repository.find_sign_in(db, "pending", secret, now)
    if found is None:
        raise invalid_sign_in()
    lock_person(db, found)
    sign_in = repository.lock_sign_in(db, "pending", secret, now)
    if sign_in is None:
        raise invalid_sign_in()
    return sign_in


def create_account(form: PendingSignIn, engine: Engine, signer: Signer) -> Result:
    now = datetime.now(UTC)
    with Session(engine) as db, db.begin():
        sign_in = lock_pending(db, form, now)
        pending = form.pending.get_secret_value()
        result = settle(db, sign_in, pending, signer, now, create=True)
        end_if_done(db, sign_in, result)
    return result


async def send_email_code(
    form: PendingSignIn, engine: Engine, code_key: bytes, outbox: Outbox | None
) -> None:
    if outbox is None:
        raise refused(503, "mail_unavailable")
    letter = await run_in_threadpool(email_code_letter, form, engine, code_key)
    # The letter goes out whether or not the email has an account, so its failure tells nothing.
    if not await delivered(letter, engine, outbox):
        raise refused(503, "mail_unavailable")


def email_code_letter(form: PendingSignIn, engine: Engine, code_key: bytes) -> Letter:
    with Session(engine) as db, db.begin():
        sign_in = lock_pending(db, form, datetime.now(UTC))
        email, title = sign_in.email, TITLES[sign_in.provider]
        if email is None:
            raise invalid_sign_in()

        def compose(_db: Session, id: UUID, digits: str) -> tuple[Letter, bool]:
            return sign_in_code_letter(id, email, title, digits), True

        try:
            return add_code_request(db, email, "provider_sign_in", compose, code_key)
        except TooManyCodes as error:
            raise HTTPException(
                429,
                "too_many_codes",
                headers={**NO_STORE, "Retry-After": str(error.retry_after)},
            ) from None


def confirm_email(
    form: EmailCode, engine: Engine, code_key: bytes, signer: Signer
) -> Result:
    now = datetime.now(UTC)
    result = None
    with Session(engine) as db, db.begin():
        sign_in = lock_pending(db, form, now)
        # The app repeats the request when it has lost the answer, and the code is spent by then.
        if sign_in.email_proved or redeem_email_code(db, form, sign_in, code_key, now):
            sign_in.email_proved = True
            pending = form.pending.get_secret_value()
            result = settle(db, sign_in, pending, signer, now)
            end_if_done(db, sign_in, result)
    # Commit the failed attempt before signaling the refusal to the caller.
    if result is None:
        raise refused(400, "wrong_code")
    return result


def redeem_email_code(
    db: Session,
    form: EmailCode,
    sign_in: ProviderSignIn,
    code_key: bytes,
    now: datetime,
) -> bool:
    if sign_in.email is None:
        raise invalid_sign_in()
    digits = form.code.get_secret_value()
    try:
        right = redeem_code(
            db, code_key, sign_in.email, "provider_sign_in", digits, now
        )
    except TooManyAttempts:
        raise refused(429, "too_many_attempts") from None
    if right:
        forget_codes(db, sign_in.email)
    return right


def link_pending(form: PendingLink, engine: Engine) -> Result:
    """Links the provider to the account the person has entered in another way."""
    now = datetime.now(UTC)
    with Session(engine) as db, db.begin():
        sign_in = lock_pending(db, form, now)
        session = lock_current_session(db, form.refresh_token.get_secret_value(), now)
        result = link(db, sign_in, session.account, now)
        end_if_done(db, sign_in, result)
    return result
