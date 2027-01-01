"""
Sign-in through Google: one sign-in from the browser to the tokens, and the ways to sign in of an
account. The rules are in docs/adr/0017-google-and-apple-sign-in.md.

Locks are taken in one order everywhere: the person of the provider, the email, the account, its
session, the sign-in itself. Registration and the reset of a password keep the same order.
"""

import hashlib
import logging
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import Engine
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from sso.accounts.email_codes import (
    TooManyAttempts,
    forget_codes,
    lock_email,
    redeem_code,
)
from sso.accounts.service import (
    KnownAccount,
    create_account_without_password,
    find_account,
    lock_account,
    take_account,
)
from sso.core.http import NO_STORE
from sso.core.signing import Signer
from sso.mail.outbox import Outbox
from sso.mail.transports import Letter
from sso.providers import repository
from sso.providers.apps import AppName
from sso.providers.letters import linked_letter, sign_in_code_letter, unlinked_letter
from sso.providers.pkce import proves
from sso.providers.provider import (
    TITLES,
    BrowserRequest,
    Provider,
    ProviderFailure,
    ProviderName,
)
from sso.providers.schemas import (
    AccountMissing,
    AppRequest,
    CurrentSession,
    EmailCode,
    EmailCodeRequired,
    Linked,
    LinkRequest,
    PasswordMethod,
    PendingLink,
    PendingSignIn,
    ProviderMethod,
    Refusal,
    ReturnedCode,
    SignedIn,
    SignInMethods,
    SignInOutcome,
    StartedSignIn,
)
from sso.providers.tables import ProviderLink, ProviderSignIn
from sso.registration.service import deliver, request_letter
from sso.sessions.service import (
    close_other_sessions,
    lock_current_session,
    lock_session,
    open_session,
    session_ended,
)

log = logging.getLogger("sso.providers")

# Time for the person to sign in to the provider, perhaps with a second factor.
BROWSER_LIFETIME = timedelta(minutes=15)
# The browser may first ask whether to open Steady.
CODE_LIFETIME = timedelta(minutes=5)
# Time to choose, to wait for a letter, or to recall the password of another account.
PENDING_LIFETIME = timedelta(minutes=30)


@dataclass(frozen=True)
class Result:
    """What a step has come to. It is raised or returned only after the commit."""

    outcome: SignInOutcome | Refusal
    letter: Letter | None = None


def digest(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def refused(status: int, name: str) -> HTTPException:
    return HTTPException(status, name, headers=NO_STORE)


def invalid_sign_in() -> HTTPException:
    return refused(400, "invalid_sign_in")


# From the app to the provider


def start_sign_in(
    name: ProviderName, provider: Provider, form: AppRequest, engine: Engine
) -> StartedSignIn:
    with Session(engine) as db, db.begin():
        return send_to_provider(db, name, provider, form, datetime.now(UTC))


def start_linking(
    name: ProviderName, provider: Provider, form: LinkRequest, engine: Engine
) -> StartedSignIn:
    now = datetime.now(UTC)
    with Session(engine) as db, db.begin():
        session = lock_current_session(db, form.refresh_token.get_secret_value(), now)
        return send_to_provider(db, name, provider, form, now, session.id)


def send_to_provider(
    db: Session,
    name: ProviderName,
    provider: Provider,
    form: AppRequest,
    now: datetime,
    session_id: UUID | None = None,
) -> StartedSignIn:
    request = BrowserRequest(
        state=secrets.token_urlsafe(32),
        nonce=secrets.token_urlsafe(32),
        verifier=secrets.token_urlsafe(32),
    )
    repository.add_sign_in(
        db,
        ProviderSignIn(
            id=uuid4(),
            provider=name,
            app=form.app,
            code_challenge=form.code_challenge,
            session_id=session_id,
            step="browser",
            digest=digest(request.state),
            expires_at=now + BROWSER_LIFETIME,
            nonce=request.nonce,
            provider_verifier=request.verifier,
            email_proved=False,
        ),
    )
    repository.delete_some_sign_ins(db, until=now)
    return StartedSignIn(
        authorization_url=provider.address(request),
        expires_in=int(BROWSER_LIFETIME.total_seconds()),
    )


# From the provider to the app


@dataclass(frozen=True)
class Return:
    app: AppName
    code: str


def take_back(
    name: ProviderName,
    provider: Provider,
    engine: Engine,
    *,
    state: str,
    code: str | None,
    error: str | None,
) -> Return | None:
    """
    The app to return to and its code, or None for a `state` that is unknown, used or too old.
    Nothing is decided here: whoever has opened this address may not be the person in the app.
    """
    returned = secrets.token_urlsafe(32)
    now = datetime.now(UTC)
    # Committed before the provider is asked: no connection is held meanwhile, and the same answer
    # is not taken twice.
    with Session(engine, expire_on_commit=False) as db, db.begin():
        sign_in = repository.take_answer(
            db,
            name,
            digest(state),
            now,
            next_digest=digest(returned),
            expires_at=now + CODE_LIFETIME,
        )
    if sign_in is None:
        return None
    refusal: Refusal | None = None
    person = None
    if error == "access_denied":
        refusal = "cancelled"
    elif error or not code:
        refusal = "provider_failed"
        log.error("%s has sent the person back without a code", TITLES[name])
    else:
        assert sign_in.nonce and sign_in.provider_verifier
        try:
            person = provider.person(code, sign_in.nonce, sign_in.provider_verifier)
        except ProviderFailure as failure:
            refusal = "provider_failed"
            log.error("%s did not name the person. %s", TITLES[name], failure)
    with Session(engine) as db, db.begin():
        repository.store_answer(
            db,
            sign_in.id,
            expires_at=datetime.now(UTC) + CODE_LIFETIME,
            refusal=refusal,
            subject=person.subject if person else None,
            email=person.email if person else None,
            email_proved=person is not None and person.vouches_for_email,
        )
    return Return(app=sign_in.app, code=returned)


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
            pending = secrets.token_urlsafe(32)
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
        return signed_in(db, signer, account, now, linked.letter)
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
) -> Result:
    return Result(SignedIn(tokens=open_session(db, signer, account, now)), letter)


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


def link(
    db: Session, sign_in: ProviderSignIn, account: KnownAccount, now: datetime
) -> Result:
    """
    The person of the provider signs in to this account from now on. The caller holds the locks of
    both. The letter goes to the email of the account.
    """
    assert sign_in.subject
    owner = repository.account_of_subject(db, sign_in.provider, sign_in.subject)
    if owner == account.id:
        return Result(Linked())
    if owner:
        return Result("linked_to_other_account")
    links = repository.links_of_account(db, account.id)
    if any(link.provider == sign_in.provider for link in links):
        return Result("account_has_other_link")
    repository.add_link(
        db,
        ProviderLink(
            account_id=account.id,
            provider=sign_in.provider,
            subject=sign_in.subject,
            email=sign_in.email,
            linked_at=now,
        ),
    )
    title = TITLES[sign_in.provider]
    return Result(Linked(), linked_letter(account.email, title, sign_in.email))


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
    form: PendingSignIn, engine: Engine, code_key: bytes, outbox: Outbox
) -> None:
    letter = await run_in_threadpool(email_code_letter, form, engine, code_key)
    # The letter goes out whether or not the email has an account, so its failure tells nothing.
    await deliver(letter, engine, outbox)


def email_code_letter(form: PendingSignIn, engine: Engine, code_key: bytes) -> Letter:
    secret = digest(form.pending.get_secret_value())
    with Session(engine) as db:
        sign_in = repository.find_sign_in(db, "pending", secret, datetime.now(UTC))
    if sign_in is None or sign_in.email is None:
        raise invalid_sign_in()
    email = sign_in.email
    title = TITLES[sign_in.provider]

    def compose(_db: Session, id: UUID, digits: str) -> tuple[Letter, bool]:
        return sign_in_code_letter(id, email, title, digits), True

    letter = request_letter(email, "provider_sign_in", compose, engine, code_key)
    assert letter is not None
    return letter


def confirm_email(
    form: EmailCode, engine: Engine, code_key: bytes, signer: Signer
) -> Result:
    now = datetime.now(UTC)
    with Session(engine) as db, db.begin():
        sign_in = lock_pending(db, form, now)
        email = sign_in.email
        if email is None:
            raise invalid_sign_in()
        digits = form.code.get_secret_value()
        try:
            right = redeem_code(db, code_key, email, "provider_sign_in", digits, now)
        except TooManyAttempts:
            raise refused(429, "Too many attempts") from None
        if right:
            forget_codes(db, email)
            sign_in.email_proved = True
            pending = form.pending.get_secret_value()
            result = settle(db, sign_in, pending, signer, now)
            end_if_done(db, sign_in, result)
    # Commit the failed attempt before signaling the refusal to the caller.
    if not right:
        raise refused(400, "wrong_code")
    return result


def link_pending(form: PendingLink, engine: Engine) -> Result:
    """Links the provider to the account the person has entered in another way."""
    now = datetime.now(UTC)
    with Session(engine) as db, db.begin():
        secret = digest(form.pending.get_secret_value())
        found = repository.find_sign_in(db, "pending", secret, now)
        if found is None:
            raise invalid_sign_in()
        lock_person(db, found)
        session = lock_current_session(db, form.refresh_token.get_secret_value(), now)
        sign_in = repository.lock_sign_in(db, "pending", secret, now)
        if sign_in is None:
            raise invalid_sign_in()
        result = link(db, sign_in, session.account, now)
        end_if_done(db, sign_in, result)
    return result


# The ways to sign in of an account


def sign_in_methods(account_id: UUID, engine: Engine) -> SignInMethods:
    with Session(engine) as db:
        account = find_account(db, account_id)
        if account is None:
            raise session_ended()
        links = repository.links_of_account(db, account.id)
        methods: list[PasswordMethod | ProviderMethod] = (
            [PasswordMethod()] if account.has_password else []
        )
        methods += [
            ProviderMethod(kind=link.provider, email=link.email) for link in links
        ]
        return SignInMethods(email=account.email, methods=methods)


def unlink(name: ProviderName, form: CurrentSession, engine: Engine) -> Letter | None:
    """
    Closes the other sessions too: people unlink after a break-in. A provider that is not linked
    leaves all as it is, so a request repeated after a lost answer does no harm.
    """
    now = datetime.now(UTC)
    with Session(engine) as db, db.begin():
        session = lock_current_session(db, form.refresh_token.get_secret_value(), now)
        links = repository.links_of_account(db, session.account.id)
        unlinked = next((link for link in links if link.provider == name), None)
        if unlinked is None:
            return None
        if len(links) == 1 and not session.account.has_password:
            raise refused(409, "last_sign_in_method")
        repository.delete_link(db, unlinked)
        close_other_sessions(db, session)
    return unlinked_letter(session.account.email, TITLES[name])
