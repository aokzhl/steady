from datetime import datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column

from sso.core.database import Base
from sso.providers.apps import AppName
from sso.providers.provider import ProviderName
from sso.providers.schemas import Refusal

# browser: the person is with the provider, the secret is `state`;
# checking: the provider is asked, no secret works;
# returned: the app has the code to redeem;
# pending: the app waits for the choice of the person or the code from a letter.
Step = Literal["browser", "checking", "returned", "pending"]


class ProviderLink(Base):
    """
    A person of Google who signs in to an account of Steady. An account has one of a provider at
    most, and a person of a provider has one account.
    """

    __tablename__ = "provider_links"
    __table_args__ = (
        UniqueConstraint(
            "provider", "subject", name="uq_provider_links_provider_subject"
        ),
        CheckConstraint("provider IN ('google')", name="ck_provider_links_provider"),
    )

    account_id: Mapped[UUID] = mapped_column(
        ForeignKey("accounts.id", ondelete="RESTRICT", onupdate="RESTRICT"),
        primary_key=True,
    )
    provider: Mapped[ProviderName] = mapped_column(Text, primary_key=True)
    # The id that the provider never changes.
    subject: Mapped[str] = mapped_column(Text)
    # As the provider named it last, only to show. It finds no account.
    email: Mapped[str | None] = mapped_column(Text)
    linked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ProviderSignIn(Base):
    """
    A sign-in or a linking in progress. Each step is opened by a secret of its own, which the next
    step replaces, so none works twice.
    """

    __tablename__ = "provider_sign_ins"
    __table_args__ = (
        CheckConstraint("provider IN ('google')", name="ck_provider_sign_ins_provider"),
        CheckConstraint(
            "step IN ('browser', 'checking', 'returned', 'pending')",
            name="ck_provider_sign_ins_step",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    provider: Mapped[ProviderName] = mapped_column(Text)
    app: Mapped[AppName] = mapped_column(Text)
    # Of the secret the app keeps (RFC 7636, S256).
    code_challenge: Mapped[str] = mapped_column(String(43))
    # The session that links the provider, empty for a sign-in. Closing it ends the linking.
    session_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("device_sessions.id", ondelete="CASCADE", onupdate="RESTRICT"),
        index=True,
    )
    step: Mapped[Step] = mapped_column(Text)
    # Of the secret that opens this step.
    digest: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    # Of the request to the provider. Useless without the key of sso, and gone with the answer.
    nonce: Mapped[str | None] = mapped_column(Text)
    provider_verifier: Mapped[str | None] = mapped_column(Text)
    # What the provider has answered: a refusal, or the person.
    refusal: Mapped[Refusal | None] = mapped_column(Text)
    subject: Mapped[str | None] = mapped_column(Text)
    email: Mapped[str | None] = mapped_column(Text)
    # By the word of the provider or by a code from a letter.
    email_proved: Mapped[bool] = mapped_column(server_default=false())
