from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from pwdlib import PasswordHash
from sqlalchemy import Engine, delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from sso.accounts.email_codes import forget_codes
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
    """Takes the engine and not a connection, which it would hold while it hashes."""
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


def account_by_id(db: Session, id: UUID) -> Account:
    return db.get_one(Account, id)


def find_account_id(db: Session, email: str) -> UUID | None:
    return db.scalar(select(Account.id).where(Account.email == email))


def is_confirmed(db: Session, email: str) -> bool | None:
    """None for an email without an account."""
    return db.scalar(select(Account.confirmed).where(Account.email == email))


def lock_same_password(db: Session, account: Account) -> bool:
    """
    Whether the account still has the password it was read with. Holds a change of it until the
    caller commits.
    """
    current = db.scalar(
        select(Account.password_hash)
        .where(Account.id == account.id)
        .with_for_update(read=True)
    )
    return current == account.password_hash


def store_registration(
    db: Session, email: str, password_hash: str, now: datetime
) -> None:
    stored = {"password_hash": password_hash, "requested_at": now}
    db.execute(
        insert(Registration)
        .values(email=email, **stored)
        .on_conflict_do_update(index_elements=[Registration.email], set_=stored)
    )


def forget_old_registrations(db: Session, now: datetime) -> None:
    outdated = (
        select(Registration.email)
        .where(Registration.requested_at <= now - REGISTRATION_LIFETIME)
        .limit(100)
        .with_for_update(skip_locked=True)
    )
    db.execute(
        delete(Registration).where(Registration.email.in_(outdated)),
        execution_options={"synchronize_session": False},
    )


def own_account(db: Session, email: str, password_hash: str) -> UUID | None:
    """
    Gives the account to the person who has just proved that the email is theirs. Returns the id
    of an account that was there before, locked: the caller closes its sessions and commits both.
    """
    account = db.scalar(select(Account).where(Account.email == email).with_for_update())
    if account is None:
        db.add(
            Account(
                id=uuid4(), email=email, password_hash=password_hash, confirmed=True
            )
        )
        return None
    account.password_hash = password_hash
    account.confirmed = True
    return account.id


def end_registration(db: Session, email: str) -> None:
    """Neither the password of the registration nor a code of the email works any more."""
    db.execute(delete(Registration).where(Registration.email == email))
    forget_codes(db, email)
