"""Six-digit codes sent by email: limits, storage and redemption."""

import hashlib
import hmac
import math
import secrets
from datetime import datetime, timedelta
from typing import Literal
from uuid import uuid4

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from sso.models import EmailCode

Purpose = Literal["confirm_email", "reset_password"]

CODE_LIFETIME = timedelta(minutes=15)
RESEND_INTERVAL = timedelta(seconds=60)
LIMIT_WINDOW = timedelta(hours=1)
CODES_PER_WINDOW = 5
ATTEMPTS_PER_CODE = 5
NO_DIGEST = "0" * 64


class TooManyCodes(Exception):
    def __init__(self, wait: timedelta):
        self.retry_after = max(1, math.ceil(wait.total_seconds()))


class TooManyAttempts(Exception):
    pass


def lock_email(db: Session, email: str) -> None:
    """Holds other requests for the email until commit, also when it has no row to lock."""
    db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(email, 0))))


def request_code(db: Session, email: str, purpose: Purpose, now: datetime) -> EmailCode:
    """
    A request within the limits of the email, without a code yet. Once added, it counts and
    retires the previous code. The caller holds the lock of the email.
    """
    requests = db.execute(
        select(EmailCode.sent_at, EmailCode.undelivered)
        .where(
            EmailCode.email == email,
            EmailCode.purpose == purpose,
            EmailCode.sent_at > now - LIMIT_WINDOW,
        )
        .order_by(EmailCode.sent_at.desc())
        .limit(CODES_PER_WINDOW)
    ).all()
    if len(requests) == CODES_PER_WINDOW:
        raise TooManyCodes(requests[-1].sent_at + LIMIT_WINDOW - now)
    if requests and not requests[0].undelivered:
        wait = requests[0].sent_at + RESEND_INTERVAL - now
        if wait > timedelta(0):
            raise TooManyCodes(wait)
    outdated = (
        select(EmailCode.id)
        .where(EmailCode.sent_at <= now - LIMIT_WINDOW)
        .limit(100)
        .with_for_update(skip_locked=True)
    )
    db.execute(
        delete(EmailCode).where(EmailCode.id.in_(outdated)),
        execution_options={"synchronize_session": False},
    )
    return EmailCode(
        id=uuid4(),
        email=email,
        purpose=purpose,
        digest=None,
        sent_at=now,
        expires_at=now + CODE_LIFETIME,
        attempts=0,
        undelivered=False,
    )


def code_digest(key: bytes, request: EmailCode, code: str) -> str:
    # Six digits fall to a search in no time, so the digest needs a key kept outside the database.
    return hmac.new(key, f"{request.id}:{code}".encode(), hashlib.sha256).hexdigest()


def new_code() -> str:
    return f"{secrets.randbelow(1_000_000):06}"


def redeem_code(
    db: Session, key: bytes, email: str, purpose: Purpose, code: str, now: datetime
) -> bool:
    """
    Whether `code` is the current one. The caller holds the lock of the email, commits a failed
    attempt too, and deletes a redeemed code with `forget_codes`.
    """
    request = db.scalar(
        select(EmailCode)
        .where(EmailCode.email == email, EmailCode.purpose == purpose)
        .order_by(EmailCode.sent_at.desc())
        .limit(1)
    )
    if request is None or request.expires_at <= now:
        return False
    if request.attempts >= ATTEMPTS_PER_CODE:
        raise TooManyAttempts
    # An unknown email got no code, so nothing matches, but the attempts count alike.
    if hmac.compare_digest(
        code_digest(key, request, code), request.digest or NO_DIGEST
    ):
        return True
    request.attempts += 1
    return False


def forget_codes(db: Session, email: str) -> None:
    db.execute(
        delete(EmailCode).where(EmailCode.email == email),
        execution_options={"synchronize_session": False},
    )
