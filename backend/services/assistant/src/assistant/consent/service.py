"""What a person agrees to before anything goes to the model, and whether an account has agreed.

This text is the only one: the clients show it as it comes, and a consent holds for the version it was given
to. The version follows from the words, so a change of any of them, or of the recipients, asks everybody again.
The recipients are the providers the settings let the requests go to (`providers.py`).
"""

import hashlib
import json
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from typing import Literal
from uuid import UUID

from sqlalchemy import Select, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.consent.tables import beta_accounts, consents


@dataclass(frozen=True)
class ConsentText:
    recipients: tuple[str, ...]
    """Who gets the data, by name."""
    purpose: str
    sent: str
    recipients_note: str
    """Under «Кому»: who gets the data and when, and what Steady keeps itself."""
    changes: str
    summary: str
    """All of it in a line, for the settings."""

    @property
    def version(self) -> str:
        words = json.dumps(asdict(self), ensure_ascii=False)
        return hashlib.sha256(words.encode()).hexdigest()[:16]


def _listed(names: Sequence[str], last: str) -> str:
    return f" {last} ".join(filter(None, [", ".join(names[:-1]), names[-1]]))


def consent_to(chat: Sequence[str], search: Sequence[str]) -> ConsentText:
    """The text for these providers, by name, of the model of the chat and of the vectors."""
    recipients = tuple(dict.fromkeys(["OpenRouter", *chat, *search]))
    return ConsentText(
        recipients=recipients,
        purpose="Чтобы отвечать и готовить изменения, он отправляет данные стороннему ИИ.",
        sent="Ваши сообщения, задачи, заметки, проекты, метки и результаты фокуса, а также дата, время и часовой пояс",
        recipients_note=". ".join(
            (
                f"OpenRouter, а через него – {_listed(chat, 'или')} для ответов и "
                f"{_listed(search, 'или')} для поиска по заметкам",
                "Используем только тех, кто не хранит данные",
                "Чтобы искать по смыслу, названия и заметки всех задач отправляются сразу после разрешения "
                "и при каждой правке",
                "Чаты хранятся на сервере Steady, пока вы их не удалите",
            )
        ),
        changes="Ничего без вашего нажатия",
        summary="Сообщения, задачи, заметки, проекты, метки, результаты фокуса, дата, время и часовой пояс "
        f"отправляются {_listed(recipients, 'и')}",
    )


Denial = Literal["not_in_beta", "consent_required"]


class AccessDenied(Exception):
    """The account may not use the model."""

    def __init__(self, denial: Denial):
        self.denial: Denial = denial


async def is_in_beta(db: AsyncConnection, owner: UUID) -> bool:
    found = await db.scalar(
        select(beta_accounts.c.owner_id).where(beta_accounts.c.owner_id == owner)
    )
    return found is not None


async def is_given(db: AsyncConnection, owner: UUID, text: ConsentText) -> bool:
    """Whether the consent of the account is to this text.

    It holds the consent until the end of the transaction: a withdrawal at the same time waits, and then finds
    what the transaction has begun.
    """
    given = await db.scalar(
        select(consents.c.version)
        .where(consents.c.owner_id == owner)
        .with_for_update(read=True)
    )
    return given == text.version


async def require_access(db: AsyncConnection, owner: UUID, text: ConsentText) -> None:
    if not await is_in_beta(db, owner):
        raise AccessDenied("not_in_beta")
    if not await is_given(db, owner, text):
        raise AccessDenied("consent_required")


async def give(db: AsyncConnection, owner: UUID, text: ConsentText) -> None:
    given = {
        "version": text.version,
        "recipients": list(text.recipients),
        "given_at": func.now(),
    }
    await db.execute(
        insert(consents)
        .values(owner_id=owner, **given)
        .on_conflict_do_update(index_elements=[consents.c.owner_id], set_=given)
    )


async def withdraw(db: AsyncConnection, owner: UUID) -> None:
    """What is kept only because of the consent is for the caller to delete, in the same transaction."""
    await db.execute(delete(consents).where(consents.c.owner_id == owner))


def allowed_owners(text: ConsentText) -> Select[tuple[UUID]]:
    """A subquery: the accounts that may use the Assistant and have consented to `text`."""
    return (
        select(consents.c.owner_id)
        .join(beta_accounts, beta_accounts.c.owner_id == consents.c.owner_id)
        .where(consents.c.version == text.version)
    )


def held_owners(text: ConsentText, besides: Select[tuple[UUID]]) -> Select[tuple[UUID]]:
    """The allowed ones without `besides`, for whoever begins to keep something of them.

    It holds their consents until the end of the transaction. A withdrawal at the same time goes first, and then
    there is no consent to find, or it waits, and then finds what the transaction has begun.
    """
    return (
        allowed_owners(text)
        .where(consents.c.owner_id.not_in(besides))
        .with_for_update(read=True, of=consents)
    )
