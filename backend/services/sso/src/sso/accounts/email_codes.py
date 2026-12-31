"""Six-digit codes sent by email: limits, storage and redemption."""

import hashlib
import hmac
import math
import secrets
from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID, uuid4

from sqlalchemy import Connection, delete, func, select, update
from sqlalchemy.orm import Session

from sso.accounts.tables import EmailCode

Purpose = Literal["confirm_email", "reset_password"]

CODE_LIFETIME = timedelta(minutes=15)
RESEND_INTERVAL = timedelta(seconds=60)
LIMIT_WINDOW = timedelta(hours=1)
CODES_PER_WINDOW = 5
# With the letters the mail service did not take.
REQUESTS_PER_WINDOW = 20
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
    A request within the limits of the email, without a code yet. Once `store_code` adds it, it
    counts and retires the previous code. The caller holds the lock of the email.
    """
    requests = db.execute(
        select(EmailCode.sent_at, EmailCode.undelivered)
        .where(
            EmailCode.email == email,
            EmailCode.purpose == purpose,
            EmailCode.sent_at > now - LIMIT_WINDOW,
        )
        .order_by(EmailCode.sent_at.desc())
        .limit(REQUESTS_PER_WINDOW)
    ).all()
    # A letter the mail service did not take must not keep the owner out once mail is back.
    sent = [request.sent_at for request in requests if not request.undelivered]
    waits = [timedelta(0)]
    if sent:
        waits.append(sent[0] + RESEND_INTERVAL - now)
    if len(sent) >= CODES_PER_WINDOW:
        waits.append(sent[CODES_PER_WINDOW - 1] + LIMIT_WINDOW - now)
    if len(requests) == REQUESTS_PER_WINDOW:
        waits.append(requests[-1].sent_at + LIMIT_WINDOW - now)
    if max(waits) > timedelta(0):
        raise TooManyCodes(max(waits))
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


def forget_old_codes(db: Session, now: datetime) -> None:
    """Deletes rows of any email that no longer count, a few at a time."""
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


def code_digest(key: bytes, request: EmailCode, code: str) -> str:
    # Six digits fall to a search in no time, so the digest needs a key kept outside the database.
    return hmac.new(key, f"{request.id}:{code}".encode(), hashlib.sha256).hexdigest()


def new_code() -> str:
    return f"{secrets.randbelow(1_000_000):06}"


def store_code(
    db: Session, key: bytes, request: EmailCode, code: str, *, sent: bool
) -> None:
    """Adds the request. A code that no letter carries is not kept, though it costs the same."""
    digest = code_digest(key, request, code)
    request.digest = digest if sent else None
    db.add(request)


def void_undelivered_code(connection: Connection, id: UUID) -> None:
    """The next code need not wait, and the one nobody was told about cannot be guessed."""
    connection.execute(
        update(EmailCode)
        .where(EmailCode.id == id)
        .values(undelivered=True, digest=None)
    )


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
