"""To the provider and back. Nothing is decided here: the app does that with the code it gets."""

import logging
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import Engine
from sqlalchemy.orm import Session

from sso.providers import repository
from sso.providers.apps import AppName
from sso.providers.proofs import digest, new_secret
from sso.providers.provider import (
    TITLES,
    BrowserRequest,
    Provider,
    ProviderFailure,
)
from sso.providers.schemas import AppRequest, LinkRequest, Refusal, StartedSignIn
from sso.providers.tables import ProviderSignIn
from sso.sessions.service import lock_current_session

log = logging.getLogger("sso.providers")

# Time for the person to sign in to the provider, perhaps with a second factor.
BROWSER_LIFETIME = timedelta(minutes=15)
# The browser may first ask whether to open Steady.
CODE_LIFETIME = timedelta(minutes=5)


def start_sign_in(
    provider: Provider, form: AppRequest, engine: Engine
) -> StartedSignIn:
    with Session(engine) as db, db.begin():
        return send_to_provider(db, provider, form, datetime.now(UTC))


def start_linking(
    provider: Provider, form: LinkRequest, engine: Engine
) -> StartedSignIn:
    now = datetime.now(UTC)
    with Session(engine) as db, db.begin():
        session = lock_current_session(db, form.refresh_token.get_secret_value(), now)
        return send_to_provider(db, provider, form, now, session.id)


def send_to_provider(
    db: Session,
    provider: Provider,
    form: AppRequest,
    now: datetime,
    session_id: UUID | None = None,
) -> StartedSignIn:
    request = BrowserRequest(
        state=new_secret(), nonce=new_secret(), verifier=new_secret()
    )
    repository.add_sign_in(
        db,
        ProviderSignIn(
            id=uuid4(),
            provider=provider.name,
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


@dataclass(frozen=True)
class AppReturn:
    app: AppName
    code: str


def take_back(
    provider: Provider,
    engine: Engine,
    *,
    state: str,
    code: str | None,
    error: str | None,
) -> AppReturn | None:
    """
    The app to return to and its code, or None for a `state` that is unknown, used or too old.
    Nothing is decided here: whoever has opened this address may not be the person in the app.
    """
    returned = new_secret()
    now = datetime.now(UTC)
    # Committed before the provider is asked: no connection is held meanwhile, and the same answer
    # is not taken twice.
    with Session(engine, expire_on_commit=False) as db, db.begin():
        sign_in = repository.take_answer(
            db,
            provider.name,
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
        log.error("%s has sent the person back without a code", TITLES[provider.name])
    else:
        assert sign_in.nonce and sign_in.provider_verifier
        try:
            person = provider.person(code, sign_in.nonce, sign_in.provider_verifier)
        except ProviderFailure as failure:
            refusal = "provider_failed"
            log.error("%s did not name the person. %s", TITLES[provider.name], failure)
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
    return AppReturn(app=sign_in.app, code=returned)
