from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from pwdlib import PasswordHash
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from sso.accounts import repository
from sso.accounts.email_codes import forget_codes, lock_email
from sso.accounts.tables import Account

# An email whose code did not come for this long may be forgotten together with its password.
REGISTRATION_LIFETIME = timedelta(days=7)

_hasher = PasswordHash.recommended()

# Stands in `password_hash` of an account without a password. It looks like any Argon2 hash, but no
# password is known to give it, so sign-in refuses such an account as it refuses a wrong password:
# in the same time, and also by the code that knew no such accounts.
NO_PASSWORD = f"$argon2id$v=19$m=65536,t=3,p=4${'A' * 22}${'A' * 43}"


def hash_password(password: str) -> str:
    """Takes 64 MB, so requests come here through `sso.core.hashing`."""
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    return _hasher.verify(password, password_hash)


_dummy_hash = hash_password("unused")


class EmailNotConfirmed(Exception):
    """The password is right, but its registration still waits for the code."""


class EmailTaken(Exception):
    """The email already has an account."""


@dataclass(frozen=True)
class KnownAccount:
    """An account as it was read, for the other features: they do not see its table."""

    id: UUID
    email: str
    password_hash: str = field(repr=False)

    @property
    def has_password(self) -> bool:
        return self.password_hash != NO_PASSWORD


def known_account(account: Account) -> KnownAccount:
    return KnownAccount(account.id, account.email, account.password_hash)


def normalized_email(value: str) -> str:
    return value.strip().casefold()


def authenticate(engine: Engine, email: str, password: str) -> KnownAccount | None:
    """Takes the engine and not a connection, which it would hold while it hashes."""
    address = normalized_email(email)
    with Session(engine) as db:
        account = repository.account_by_email(db, address)
        registration = repository.registration_since(
            db, address, datetime.now(UTC) - REGISTRATION_LIFETIME
        )
    valid = verify_password(password, account.password_hash if account else _dummy_hash)
    if account and valid and account.confirmed:
        return known_account(account)
    # Both hashes are checked for every refusal: its time must not tell which of them exist.
    waiting = verify_password(
        password, registration.password_hash if registration else _dummy_hash
    )
    if waiting or (account and valid):
        raise EmailNotConfirmed
    return None


def account_by_id(db: Session, id: UUID) -> KnownAccount:
    return known_account(repository.account_by_id(db, id))


def find_account(db: Session, id: UUID) -> KnownAccount | None:
    account = repository.find_account(db, id)
    return known_account(account) if account else None


def lock_account(db: Session, id: UUID) -> KnownAccount:
    """Holds until commit whoever opens a session of the account or changes how it signs in."""
    return known_account(repository.lock_account_by_id(db, id))


def find_account_id(engine: Engine, email: str) -> UUID | None:
    with Session(engine) as db:
        return repository.find_account_id(db, email)


def is_confirmed(db: Session, email: str) -> bool | None:
    """None for an email without an account."""
    return repository.is_confirmed(db, email)


def lock_same_password(db: Session, account: KnownAccount) -> bool:
    """
    Whether the account still has the password it was read with. Holds a change of it until the
    caller commits.
    """
    return repository.lock_password_hash(db, account.id) == account.password_hash


def is_registered(db: Session, email: str, now: datetime) -> bool:
    """Whether a registration of the email still waits for its code."""
    waiting = repository.registration_since(db, email, now - REGISTRATION_LIFETIME)
    return waiting is not None


def store_registration(
    db: Session, email: str, password_hash: str, now: datetime
) -> None:
    repository.store_registration(db, email, password_hash, now)


def forget_old_registrations(db: Session, now: datetime) -> None:
    repository.delete_some_registrations(db, until=now - REGISTRATION_LIFETIME)


def own_account(db: Session, email: str, password_hash: str) -> UUID | None:
    """
    Gives the account to the person who has just proved that the email is theirs. Returns the id
    of an account that was there before, locked: the caller closes its sessions and commits both.
    """
    account = repository.lock_account(db, email)
    if account is None:
        repository.add_confirmed_account(db, uuid4(), email, password_hash)
        return None
    account.password_hash = password_hash
    account.confirmed = True
    return account.id


def take_account(db: Session, email: str) -> KnownAccount | None:
    """
    The account of the email, locked, for the person who has just proved that the email is theirs
    and sets no password. An account whose email nobody had confirmed loses its password: a stranger
    may have set it. The caller holds the lock of the email.
    """
    account = repository.lock_account(db, email)
    if account is None:
        return None
    if not account.confirmed:
        account.confirmed = True
        account.password_hash = NO_PASSWORD
        end_registration(db, email)
    return known_account(account)


def create_account_without_password(db: Session, email: str) -> KnownAccount:
    """
    For the person who has proved that the email is theirs. An unfinished registration of it ends
    with its password. The caller holds the lock of the email and has found no account.
    """
    account = KnownAccount(uuid4(), email, NO_PASSWORD)
    end_registration(db, email)
    repository.add_confirmed_account(db, account.id, email, account.password_hash)
    return account


def end_registration(db: Session, email: str) -> None:
    """Neither the password of the registration nor a code of the email works any more."""
    repository.delete_registration(db, email)
    forget_codes(db, email)


def provision_account(engine: Engine, email: str, password_hash: str) -> UUID:
    """A confirmed account made by the team, or `EmailTaken`."""
    account_id = uuid4()
    with Session(engine) as db, db.begin():
        # The owner may be confirming the same email right now.
        lock_email(db, email)
        if repository.find_account_id(db, email):
            raise EmailTaken
        end_registration(db, email)
        repository.add_confirmed_account(db, account_id, email, password_hash)
    return account_id
