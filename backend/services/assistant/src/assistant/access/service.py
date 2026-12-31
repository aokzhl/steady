from dataclasses import asdict
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from assistant.access.schemas import Access, ShownConsent
from assistant.chats.past_chats import delete_chats
from assistant.chats.replies import Replies
from assistant.consent import service as consent
from assistant.consent.service import ConsentText
from assistant.core.http import NO_STORE
from assistant.note_search.text_index import forget_texts


async def _access_of(db: AsyncConnection, owner: UUID, text: ConsentText) -> Access:
    return Access(
        in_beta=await consent.is_in_beta(db, owner),
        consent_given=await consent.is_given(db, owner, text),
        consent=ShownConsent(version=text.version, **asdict(text)),
    )


async def access_of(engine: AsyncEngine, owner: UUID, text: ConsentText) -> Access:
    async with engine.connect() as db:
        return await _access_of(db, owner, text)


async def give_consent(
    engine: AsyncEngine, owner: UUID, text: ConsentText, version: str
) -> Access:
    """`version` is of the text the person was shown."""
    async with engine.begin() as db:
        if not await consent.is_in_beta(db, owner):
            raise HTTPException(403, "not_in_beta", headers=NO_STORE)
        if version != text.version:
            raise HTTPException(409, "consent_changed", headers=NO_STORE)
        await consent.give(db, owner, text)
        return await _access_of(db, owner, text)


async def withdraw_consent(
    engine: AsyncEngine, replies: Replies, owner: UUID, delete_history: bool
) -> None:
    """Forget the consent and what is kept only because of it, all at once, and stop the replies.

    What Focus is just sending to the search index waits for this, and then finds no index.
    """
    async with engine.begin() as db:
        await consent.withdraw(db, owner)
        await forget_texts(db, owner)
        gone = await delete_chats(db, owner) if delete_history else None
    replies.drop(gone or [])
    await replies.stop_all(owner)
