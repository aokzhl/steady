"""Queries to the tables of the feature. The caller opens the transaction and ends it."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import Connection, Select, delete, select
from sqlalchemy.orm import Session

from sso.sessions.tables import DeviceSession, SpentRefreshToken


def add_native_session(
    db: Session, id: UUID, account_id: UUID, refresh_digest: str, expires_at: datetime
) -> None:
    db.add(
        DeviceSession(
            id=id,
            account_id=account_id,
            transport="native",
            refresh_digest=refresh_digest,
            expires_at=expires_at,
        )
    )


def native_session(db: Session, refresh_digest: str) -> UUID | None:
    return db.scalar(
        select(DeviceSession.id).where(
            DeviceSession.refresh_digest == refresh_digest,
            DeviceSession.transport == "native",
        )
    )


def account_of_session(db: Session, id: UUID) -> UUID | None:
    return db.scalar(select(DeviceSession.account_id).where(DeviceSession.id == id))


def lock_session(db: Session, id: UUID) -> DeviceSession | None:
    return db.get(DeviceSession, id, with_for_update=True, populate_existing=True)


def lock_native_session(db: Session, refresh_digest: str) -> DeviceSession | None:
    return db.scalar(
        select(DeviceSession)
        .where(
            DeviceSession.refresh_digest == refresh_digest,
            DeviceSession.transport == "native",
        )
        .with_for_update()
    )


def add_spent_token(db: Session, digest: str, session_id: UUID) -> None:
    db.add(SpentRefreshToken(digest=digest, session_id=session_id))


def session_of_spent_token(digest: str) -> Select[tuple[UUID]]:
    return select(SpentRefreshToken.session_id).where(
        SpentRefreshToken.digest == digest
    )


def delete_session(db: Session, session: DeviceSession) -> None:
    db.delete(session)


def delete_session_of_spent_token(db: Session, digest: str) -> None:
    db.execute(
        delete(DeviceSession).where(
            DeviceSession.id.in_(session_of_spent_token(digest))
        )
    )


def delete_native_session(connection: Connection, refresh_digest: str) -> bool:
    """Whether there was one."""
    deleted = connection.execute(
        delete(DeviceSession).where(
            DeviceSession.transport == "native",
            DeviceSession.refresh_digest == refresh_digest,
        )
    )
    return deleted.rowcount > 0


def delete_native_session_of_spent_token(connection: Connection, digest: str) -> None:
    connection.execute(
        delete(DeviceSession).where(
            DeviceSession.transport == "native",
            DeviceSession.id.in_(session_of_spent_token(digest)),
        )
    )


def delete_sessions_of_account(
    db: Session, account_id: UUID, *, keep: UUID | None = None
) -> None:
    closed = delete(DeviceSession).where(DeviceSession.account_id == account_id)
    if keep:
        closed = closed.where(DeviceSession.id != keep)
    db.execute(closed)
