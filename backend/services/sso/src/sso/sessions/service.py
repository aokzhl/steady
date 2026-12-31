import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Protocol
from uuid import UUID, uuid4

import jwt
from fastapi import HTTPException
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from sso.accounts.service import (
    EmailNotConfirmed,
    account_by_id,
    authenticate,
    lock_same_password,
)
from sso.core.signing import Signer, SigningKey, required_signer
from sso.sessions import repository
from sso.sessions.schemas import ACCESS_LIFETIME, SignIn, Tokens

EMAIL_NOT_CONFIRMED = "email_not_confirmed"
SESSION_LIFETIME = timedelta(days=30)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("ascii")).hexdigest()


class TokenOwner(Protocol):
    """What a token tells of an account."""

    @property
    def id(self) -> UUID: ...
    @property
    def email(self) -> str: ...


def issue_tokens(
    key: SigningKey, issuer: str, account: TokenOwner, now: datetime
) -> Tokens:
    access = jwt.encode(
        {
            "iss": issuer,
            "sub": str(account.id),
            "aud": "steady-focus",
            "email": account.email,
            "exp": now + ACCESS_LIFETIME,
            "iat": now,
            "jti": str(uuid4()),
        },
        key.private,
        algorithm="RS256",
        headers={"kid": key.kid, "typ": "at+jwt"},
    )
    return Tokens(access_token=access, refresh_token=secrets.token_urlsafe(32))


def start_session(form: SignIn, engine: Engine, signer: Signer | None) -> Tokens:
    signer = required_signer(signer)
    denied = HTTPException(
        401, "Invalid email or password", headers={"Cache-Control": "no-store"}
    )
    try:
        account = authenticate(engine, form.email, form.password.get_secret_value())
    except EmailNotConfirmed:
        raise HTTPException(
            403, EMAIL_NOT_CONFIRMED, headers={"Cache-Control": "no-store"}
        ) from None
    if account is None:
        raise denied
    now = datetime.now(UTC)
    tokens = issue_tokens(signer.key, signer.issuer, account, now)
    with Session(engine) as db, db.begin():
        # A password reset may have closed the sessions since the password was checked.
        if not lock_same_password(db, account):
            raise denied
        repository.add_native_session(
            db,
            id=uuid4(),
            account_id=account.id,
            refresh_digest=digest(tokens.refresh_token),
            expires_at=now + SESSION_LIFETIME,
        )
    return tokens


def rotate_session(value: str, engine: Engine, signer: Signer | None) -> Tokens:
    denied = HTTPException(
        401, "Invalid refresh token", headers={"Cache-Control": "no-store"}
    )
    if not value.isascii() or not 1 <= len(value) <= 256:
        raise denied
    presented = digest(value)
    signer = required_signer(signer)
    with Session(engine) as db, db.begin():
        current = repository.lock_native_session(db, presented)
        now = datetime.now(UTC)
        if current is None:
            # At READ COMMITTED this query sees a concurrent rotation after the lock wait.
            repository.delete_session_of_spent_token(db, presented)
        elif current.expires_at <= now:
            repository.delete_session(db, current)
        else:
            account = account_by_id(db, current.account_id)
            issued = issue_tokens(signer.key, signer.issuer, account, now)
            repository.add_spent_token(db, presented, current.id)
            current.refresh_digest = digest(issued.refresh_token)
            current.expires_at = now + SESSION_LIFETIME
            return issued
    # Commit revocation before signaling the refusal to the caller.
    raise denied


def end_session(value: str, engine: Engine) -> None:
    if value.isascii():
        presented = digest(value)
        with engine.begin() as connection:
            if not repository.delete_native_session(connection, presented):
                # A concurrent rotation may have committed while DELETE waited.
                # Read spent tokens in a new READ COMMITTED statement snapshot.
                repository.delete_native_session_of_spent_token(connection, presented)


def close_sessions(db: Session, account_id: UUID) -> None:
    """
    Closes every session of an account whose password the caller has changed under its lock, in the
    same transaction. A sign-in with the old password cannot add a session behind this: it checks
    the password again under the lock of the account.
    """
    repository.delete_sessions_of_account(db, account_id)
