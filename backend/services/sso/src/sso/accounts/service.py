from datetime import UTC, datetime, timedelta

from pwdlib import PasswordHash
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from sso.accounts.tables import Account, Registration

# An email whose code did not come for this long may be forgotten together with its password.
REGISTRATION_LIFETIME = timedelta(days=7)

_hasher = PasswordHash.recommended()


def hash_password(password: str) -> str:
    """Takes 64 MB, so requests come here through `sso.core.hashing`."""
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    return _hasher.verify(password, password_hash)


_dummy_hash = hash_password("unused")


class EmailNotConfirmed(Exception):
    """The password is right, but its registration still waits for the code."""


def normalized_email(value: str) -> str:
    return value.strip().casefold()


def waiting_registration(db: Session, email: str, now: datetime) -> Registration | None:
    return db.scalar(
        select(Registration).where(
            Registration.email == email,
            Registration.requested_at > now - REGISTRATION_LIFETIME,
        )
    )


def authenticate(engine: Engine, email: str, password: str) -> Account | None:
    address = normalized_email(email)
    with Session(engine) as db:
        account = db.scalar(select(Account).where(Account.email == address))
        registration = waiting_registration(db, address, datetime.now(UTC))
    valid = verify_password(password, account.password_hash if account else _dummy_hash)
    if account and valid and account.confirmed:
        return account
    # Both hashes are checked for every refusal: its time must not tell which of them exist.
    waiting = verify_password(
        password, registration.password_hash if registration else _dummy_hash
    )
    if waiting or (account and valid):
        raise EmailNotConfirmed
    return None
