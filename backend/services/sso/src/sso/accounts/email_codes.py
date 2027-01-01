"""Six-digit codes sent by email: limits, storage and redemption."""

import hashlib
import hmac
import math
import secrets
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID, uuid4

from sqlalchemy import Connection
from sqlalchemy.orm import Session

from sso.accounts import repository
from sso.accounts.tables import EmailCode

Purpose = Literal["confirm_email", "reset_password", "provider_sign_in"]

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


@dataclass(frozen=True)
class RequestedCode:
    # Also names the letter.
    id: UUID
    email: str
    purpose: Purpose
    digits: str = field(repr=False)
    requested_at: datetime


def lock_email(db: Session, email: str) -> None:
    """Holds other requests for the email until commit, also when it has no row to lock."""
    repository.lock_email(db, email)


def request_code(
    db: Session, email: str, purpose: Purpose, now: datetime
) -> RequestedCode:
    """
    A new code within the limits of the email. Once `store_code` adds it, it counts and retires the
    previous code. The caller holds the lock of the email.
    """
    requests = repository.latest_code_requests(
        db, email, purpose, since=now - LIMIT_WINDOW, limit=REQUESTS_PER_WINDOW
    )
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
    return RequestedCode(
        id=uuid4(),
        email=email,
        purpose=purpose,
        digits=f"{secrets.randbelow(1_000_000):06}",
        requested_at=now,
    )


def forget_old_codes(db: Session, now: datetime) -> None:
    """Deletes rows of any email that no longer count, a few at a time."""
    repository.delete_some_codes(db, until=now - LIMIT_WINDOW)


def code_digest(key: bytes, id: UUID, digits: str) -> str:
    # Six digits fall to a search in no time, so the digest needs a key kept outside the database.
    return hmac.new(key, f"{id}:{digits}".encode(), hashlib.sha256).hexdigest()


def store_code(db: Session, key: bytes, code: RequestedCode, *, sent: bool) -> None:
    """Adds the request. A code that no letter carries is not kept, though it costs the same."""
    digest = code_digest(key, code.id, code.digits)
    repository.add_code(
        db,
        EmailCode(
            id=code.id,
            email=code.email,
            purpose=code.purpose,
            digest=digest if sent else None,
            sent_at=code.requested_at,
            expires_at=code.requested_at + CODE_LIFETIME,
            attempts=0,
            undelivered=False,
        ),
    )


def void_undelivered_code(connection: Connection, id: UUID) -> None:
    """The next code need not wait, and the one nobody was told about cannot be guessed."""
    repository.void_undelivered_code(connection, id)


def redeem_code(
    db: Session, key: bytes, email: str, purpose: Purpose, digits: str, now: datetime
) -> bool:
    """
    Whether `digits` are the current code. The caller holds the lock of the email, commits a failed
    attempt too, and deletes a redeemed code with `forget_codes`.
    """
    current = repository.latest_code(db, email, purpose)
    if current is None or current.expires_at <= now:
        return False
    if current.attempts >= ATTEMPTS_PER_CODE:
        raise TooManyAttempts
    # An unknown email got no code, so nothing matches, but the attempts count alike.
    if hmac.compare_digest(
        code_digest(key, current.id, digits), current.digest or NO_DIGEST
    ):
        return True
    current.attempts += 1
    return False


def forget_codes(db: Session, email: str) -> None:
    repository.delete_codes(db, email)
