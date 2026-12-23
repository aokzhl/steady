import argparse
import getpass
import sys
import uuid
from datetime import UTC, datetime, timedelta
from threading import BoundedSemaphore

from pwdlib import PasswordHash
from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session

from sso.database import database_url, open_database
from sso.email_codes import forget_codes, lock_email
from sso.models import Account, Registration

# An email whose code did not come for this long may be forgotten together with its password.
REGISTRATION_LIFETIME = timedelta(days=7)

_hasher = PasswordHash.recommended()
# Each operation takes 64 MB, and the container has 512. Callers hold no database connection.
_hashing = BoundedSemaphore(2)


def hash_password(password: str) -> str:
    with _hashing:
        return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    with _hashing:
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


def main() -> None:
    parser = argparse.ArgumentParser(description="Provision a confirmed Steady account")
    parser.add_argument("email")
    parser.add_argument(
        "--password-stdin", action="store_true", help="Read one password from a pipe"
    )
    args = parser.parse_args()
    email = normalized_email(args.email)
    if "@" not in email or len(email) > 320:
        parser.error("Expected an email address")
    password = (
        sys.stdin.readline().rstrip("\r\n")
        if args.password_stdin
        else getpass.getpass("Password: ")
    )
    if not 1 <= len(password) <= 1024:
        parser.error("Expected a password of 1–1024 characters")
    password_hash = hash_password(password)
    engine = open_database(database_url())
    try:
        account_id = uuid.uuid4()
        with Session(engine) as db, db.begin():
            # The owner may be confirming the same email right now.
            lock_email(db, email)
            if db.scalar(select(Account.id).where(Account.email == email)):
                parser.exit(1, "The email already has an account\n")
            db.execute(delete(Registration).where(Registration.email == email))
            forget_codes(db, email)
            db.add(
                Account(
                    id=account_id,
                    email=email,
                    password_hash=password_hash,
                    confirmed=True,
                )
            )
        print(account_id)
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
