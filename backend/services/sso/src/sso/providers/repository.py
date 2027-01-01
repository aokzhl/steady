"""Queries to the tables of the feature. The caller opens the transaction and ends it."""

from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from sso.providers.tables import ProviderLink, ProviderSignIn


def lock_subject(db: Session, provider: str, subject: str) -> None:
    key = func.hashtextextended(f"{provider}:{subject}", 0)
    db.execute(select(func.pg_advisory_xact_lock(key)))


def account_of_subject(db: Session, provider: str, subject: str) -> UUID | None:
    return db.scalar(
        select(ProviderLink.account_id).where(
            ProviderLink.provider == provider, ProviderLink.subject == subject
        )
    )


def links_of_account(db: Session, account_id: UUID) -> Sequence[ProviderLink]:
    return db.scalars(
        select(ProviderLink)
        .where(ProviderLink.account_id == account_id)
        .order_by(ProviderLink.provider)
    ).all()


def add_link(db: Session, link: ProviderLink) -> None:
    db.add(link)


def set_link_email(db: Session, provider: str, subject: str, email: str) -> None:
    db.execute(
        update(ProviderLink)
        .where(ProviderLink.provider == provider, ProviderLink.subject == subject)
        .values(email=email)
    )


def delete_link(db: Session, link: ProviderLink) -> None:
    db.delete(link)


def add_sign_in(db: Session, sign_in: ProviderSignIn) -> None:
    db.add(sign_in)


def take_answer(
    db: Session,
    provider: str,
    digest: str,
    now: datetime,
    *,
    next_digest: str,
    expires_at: datetime,
) -> ProviderSignIn | None:
    """The sign-in whose `state` has come back. A second answer with it finds nothing."""
    return db.scalar(
        update(ProviderSignIn)
        .where(
            ProviderSignIn.provider == provider,
            ProviderSignIn.digest == digest,
            ProviderSignIn.step == "browser",
            ProviderSignIn.expires_at > now,
        )
        .values(step="checking", digest=next_digest, expires_at=expires_at)
        .returning(ProviderSignIn)
    )


def store_answer(
    db: Session,
    id: UUID,
    *,
    expires_at: datetime,
    refusal: str | None,
    subject: str | None,
    email: str | None,
    email_proved: bool,
) -> None:
    db.execute(
        update(ProviderSignIn)
        .where(ProviderSignIn.id == id, ProviderSignIn.step == "checking")
        .values(
            step="returned",
            expires_at=expires_at,
            nonce=None,
            provider_verifier=None,
            refusal=refusal,
            subject=subject,
            email=email,
            email_proved=email_proved,
        )
    )


def find_sign_in(
    db: Session, step: str, digest: str, now: datetime
) -> ProviderSignIn | None:
    return db.scalar(
        select(ProviderSignIn).where(
            ProviderSignIn.digest == digest,
            ProviderSignIn.step == step,
            ProviderSignIn.expires_at > now,
        )
    )


def lock_sign_in(
    db: Session, step: str, digest: str, now: datetime
) -> ProviderSignIn | None:
    return db.scalar(
        select(ProviderSignIn)
        .where(
            ProviderSignIn.digest == digest,
            ProviderSignIn.step == step,
            ProviderSignIn.expires_at > now,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def delete_sign_in(db: Session, sign_in: ProviderSignIn) -> None:
    db.delete(sign_in)


def delete_some_sign_ins(db: Session, until: datetime) -> None:
    outdated = (
        select(ProviderSignIn.id)
        .where(ProviderSignIn.expires_at <= until)
        .limit(100)
        .with_for_update(skip_locked=True)
    )
    db.execute(
        delete(ProviderSignIn).where(ProviderSignIn.id.in_(outdated)),
        execution_options={"synchronize_session": False},
    )
