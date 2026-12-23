from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, String, Text, false
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Account(Base):
    __tablename__ = "accounts"

    id: Mapped[UUID] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(Text, unique=True)
    password_hash: Mapped[str] = mapped_column(Text)
    confirmed: Mapped[bool]


class DeviceSession(Base):
    __tablename__ = "device_sessions"
    __table_args__ = (
        CheckConstraint(
            "transport IN ('native', 'web')", name="ck_device_session_transport"
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    account_id: Mapped[UUID] = mapped_column(
        ForeignKey("accounts.id", ondelete="RESTRICT", onupdate="RESTRICT"), index=True
    )
    transport: Mapped[str] = mapped_column(Text, server_default="native")
    refresh_digest: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SpentRefreshToken(Base):
    __tablename__ = "spent_refresh_tokens"

    digest: Mapped[str] = mapped_column(Text, primary_key=True)
    session_id: Mapped[UUID] = mapped_column(
        ForeignKey("device_sessions.id", ondelete="CASCADE", onupdate="RESTRICT"),
        index=True,
    )


class Registration(Base):
    """
    The latest registration of an email that waits for a code. It is stored alike whether or not
    the email has an account, so neither the answers nor sign-in reveal one. The account appears
    in `accounts` with the confirmation. A registration nobody confirms is forgotten in a week.
    """

    __tablename__ = "registrations"

    email: Mapped[str] = mapped_column(Text, primary_key=True)
    password_hash: Mapped[str] = mapped_column(Text)
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class EmailCode(Base):
    """
    One request of a code. Rows of the last hour count towards the limits of the email, so a row
    is stored for an unknown email too; then no code was sent and the digest is empty.
    """

    __tablename__ = "email_codes"
    __table_args__ = (
        CheckConstraint(
            "purpose IN ('confirm_email', 'reset_password')",
            name="ck_email_code_purpose",
        ),
        Index("ix_email_codes_email_purpose_sent_at", "email", "purpose", "sent_at"),
    )

    # Also the Idempotency-Key of the letter.
    id: Mapped[UUID] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(Text)
    purpose: Mapped[str] = mapped_column(Text)
    digest: Mapped[str | None] = mapped_column(String(64))
    sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(server_default="0")
    # The letter was not sent: the next one need not wait a minute, and the code is void.
    undelivered: Mapped[bool] = mapped_column(server_default=false())
