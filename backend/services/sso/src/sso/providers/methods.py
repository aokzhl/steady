"""The ways to sign in of an account."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import Engine
from sqlalchemy.orm import Session

from sso.accounts.service import KnownAccount, find_account
from sso.mail.transports import Letter
from sso.providers import repository
from sso.providers.letters import linked_letter, unlinked_letter
from sso.providers.provider import TITLES, ProviderName
from sso.providers.results import Result, refused
from sso.providers.schemas import (
    CurrentSession,
    Linked,
    PasswordMethod,
    ProviderMethod,
    SignInMethods,
)
from sso.providers.tables import ProviderLink, ProviderSignIn
from sso.sessions.service import (
    close_other_sessions,
    lock_current_session,
    session_ended,
)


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
    if any(known.provider == sign_in.provider for known in links):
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
            ProviderMethod(kind=known.provider, email=known.email) for known in links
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
        unlinked = next((known for known in links if known.provider == name), None)
        if unlinked is None:
            return None
        if len(links) == 1 and not session.account.has_password:
            raise refused(409, "last_sign_in_method")
        repository.delete_link(db, unlinked)
        close_other_sessions(db, session)
    return unlinked_letter(session.account.email, TITLES[name])
