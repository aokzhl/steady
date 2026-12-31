import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Protocol
from uuid import UUID, uuid4

import jwt
from fastapi import HTTPException, Request
from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session

from sso.accounts.service import (
    EmailNotConfirmed,
    account_by_id,
    authenticate,
    lock_same_password,
)
from sso.core.signing import SigningKey, signer
from sso.sessions.schemas import ACCESS_LIFETIME, SignIn, Tokens
from sso.sessions.tables import DeviceSession, SpentRefreshToken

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


def start_session(form: SignIn, request: Request) -> Tokens:
    engine: Engine = request.app.state.database
    key = signer(request)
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
    tokens = issue_tokens(key, request.app.state.issuer, account, now)
    with Session(engine) as db, db.begin():
        # A password reset may have closed the sessions since the password was checked.
        if not lock_same_password(db, account):
            raise denied
        db.add(
            DeviceSession(
                id=uuid4(),
                account_id=account.id,
                transport="native",
                refresh_digest=digest(tokens.refresh_token),
                expires_at=now + SESSION_LIFETIME,
            )
        )
    return tokens


def rotate_session(value: str, request: Request) -> Tokens:
    denied = HTTPException(
        401, "Invalid refresh token", headers={"Cache-Control": "no-store"}
    )
    if not value.isascii() or not 1 <= len(value) <= 256:
        raise denied
    presented = digest(value)
    key = signer(request)
    with Session(request.app.state.database) as db, db.begin():
        current = db.scalar(
            select(DeviceSession)
            .where(
                DeviceSession.refresh_digest == presented,
                DeviceSession.transport == "native",
            )
            .with_for_update()
        )
        now = datetime.now(UTC)
        if current is None:
            # At READ COMMITTED this query sees a concurrent rotation after the lock wait.
            spent_session = select(SpentRefreshToken.session_id).where(
                SpentRefreshToken.digest == presented
            )
            db.execute(delete(DeviceSession).where(DeviceSession.id.in_(spent_session)))
        elif current.expires_at <= now:
            db.delete(current)
        else:
            account = account_by_id(db, current.account_id)
            issued = issue_tokens(key, request.app.state.issuer, account, now)
            db.add(SpentRefreshToken(digest=presented, session_id=current.id))
            current.refresh_digest = digest(issued.refresh_token)
            current.expires_at = now + SESSION_LIFETIME
            return issued
    # Commit revocation before signaling the refusal to the caller.
    raise denied


def end_session(value: str, request: Request) -> None:
    if value.isascii():
        presented = digest(value)
        revoke = delete(DeviceSession).where(DeviceSession.transport == "native")
        engine: Engine = request.app.state.database
        with engine.begin() as connection:
            current = connection.execute(
                revoke.where(DeviceSession.refresh_digest == presented)
            )
            if current.rowcount == 0:
                # A concurrent rotation may have committed while DELETE waited.
                # Read spent tokens in a new READ COMMITTED statement snapshot.
                spent = select(SpentRefreshToken.session_id).where(
                    SpentRefreshToken.digest == presented
                )
                connection.execute(revoke.where(DeviceSession.id.in_(spent)))


def close_sessions(db: Session, account_id: UUID) -> None:
    """
    Closes every session of an account whose password the caller has changed under its lock, in the
    same transaction. A sign-in with the old password cannot add a session behind this: it checks
    the password again under the lock of the account.
    """
    db.execute(delete(DeviceSession).where(DeviceSession.account_id == account_id))
