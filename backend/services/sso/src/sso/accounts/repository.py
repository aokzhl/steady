"""Queries to the tables of the feature. The caller opens the transaction and ends it."""

from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import Connection, Row, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from sso.accounts.tables import Account, EmailCode, Registration


def lock_email(db: Session, email: str) -> None:
    db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(email, 0))))


def account_by_email(db: Session, email: str) -> Account | None:
    return db.scalar(select(Account).where(Account.email == email))


def account_by_id(db: Session, id: UUID) -> Account:
    return db.get_one(Account, id)


def find_account(db: Session, id: UUID) -> Account | None:
    return db.get(Account, id)


def lock_account_by_id(db: Session, id: UUID) -> Account:
    return db.get_one(Account, id, with_for_update=True, populate_existing=True)


def lock_account(db: Session, email: str) -> Account | None:
    return db.scalar(select(Account).where(Account.email == email).with_for_update())


def find_account_id(db: Session, email: str) -> UUID | None:
    return db.scalar(select(Account.id).where(Account.email == email))


def is_confirmed(db: Session, email: str) -> bool | None:
    return db.scalar(select(Account.confirmed).where(Account.email == email))


def lock_password_hash(db: Session, account_id: UUID) -> str | None:
    """Others may read the account meanwhile, but not change it."""
    return db.scalar(
        select(Account.password_hash)
        .where(Account.id == account_id)
        .with_for_update(read=True)
    )


def add_confirmed_account(
    db: Session, id: UUID, email: str, password_hash: str
) -> None:
    db.add(Account(id=id, email=email, password_hash=password_hash, confirmed=True))


def registration_since(db: Session, email: str, since: datetime) -> Registration | None:
    return db.scalar(
        select(Registration).where(
            Registration.email == email, Registration.requested_at > since
        )
    )


def store_registration(
    db: Session, email: str, password_hash: str, now: datetime
) -> None:
    stored = {"password_hash": password_hash, "requested_at": now}
    db.execute(
        insert(Registration)
        .values(email=email, **stored)
        .on_conflict_do_update(index_elements=[Registration.email], set_=stored)
    )


def delete_registration(db: Session, email: str) -> None:
    db.execute(delete(Registration).where(Registration.email == email))


def delete_some_registrations(db: Session, until: datetime) -> None:
    outdated = (
        select(Registration.email)
        .where(Registration.requested_at <= until)
        .limit(100)
        .with_for_update(skip_locked=True)
    )
    db.execute(
        delete(Registration).where(Registration.email.in_(outdated)),
        execution_options={"synchronize_session": False},
    )


def latest_code_requests(
    db: Session, email: str, purpose: str, since: datetime, limit: int
) -> Sequence[Row[tuple[datetime, bool]]]:
    return db.execute(
        select(EmailCode.sent_at, EmailCode.undelivered)
        .where(
            EmailCode.email == email,
            EmailCode.purpose == purpose,
            EmailCode.sent_at > since,
        )
        .order_by(EmailCode.sent_at.desc())
        .limit(limit)
    ).all()


def latest_code(db: Session, email: str, purpose: str) -> EmailCode | None:
    return db.scalar(
        select(EmailCode)
        .where(EmailCode.email == email, EmailCode.purpose == purpose)
        .order_by(EmailCode.sent_at.desc())
        .limit(1)
    )


def add_code(db: Session, code: EmailCode) -> None:
    db.add(code)


def void_undelivered_code(connection: Connection, id: UUID) -> None:
    connection.execute(
        update(EmailCode)
        .where(EmailCode.id == id)
        .values(undelivered=True, digest=None)
    )


def delete_codes(db: Session, email: str) -> None:
    db.execute(
        delete(EmailCode).where(EmailCode.email == email),
        execution_options={"synchronize_session": False},
    )


def delete_some_codes(db: Session, until: datetime) -> None:
    outdated = (
        select(EmailCode.id)
        .where(EmailCode.sent_at <= until)
        .limit(100)
        .with_for_update(skip_locked=True)
    )
    db.execute(
        delete(EmailCode).where(EmailCode.id.in_(outdated)),
        execution_options={"synchronize_session": False},
    )
