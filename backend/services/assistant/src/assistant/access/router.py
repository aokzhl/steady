"""Whether an account may use the Assistant: its place on the list of the beta and its consent."""

from dataclasses import asdict
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant.access.schemas import (
    Access,
    ConsentChanged,
    GivenConsent,
    NotInBeta,
    ShownConsent,
)
from assistant.chats.dependencies import ReplyService
from assistant.chats.past_chats import delete_chats
from assistant.consent import service as consent
from assistant.consent.dependencies import ShownText
from assistant.consent.service import ConsentText
from assistant.core.auth import Owner, verified_owner
from assistant.core.database import Database
from assistant.core.http import NO_STORE, UNAUTHORIZED, refusal

router = APIRouter(dependencies=[Depends(verified_owner)], responses=UNAUTHORIZED)


async def access_of(db: AsyncConnection, owner: UUID, text: ConsentText) -> Access:
    return Access(
        in_beta=await consent.is_in_beta(db, owner),
        consent_given=await consent.is_given(db, owner, text),
        consent=ShownConsent(version=text.version, **asdict(text)),
    )


@router.get("/access", operation_id="getAccess")
async def get_access(
    owner: Owner, engine: Database, text: ShownText, response: Response
) -> Access:
    response.headers.update(NO_STORE)
    async with engine.connect() as db:
        return await access_of(db, owner, text)


@router.put(
    "/consent",
    operation_id="giveConsent",
    responses={
        **refusal(403, NotInBeta, "The account is not in the beta"),
        **refusal(409, ConsentChanged, "Another text is to be agreed to now"),
    },
)
async def give_consent(
    given: GivenConsent,
    owner: Owner,
    engine: Database,
    text: ShownText,
    response: Response,
) -> Access:
    """Agree to the text of the given version. From then on the account may send messages."""
    response.headers.update(NO_STORE)
    async with engine.begin() as db:
        if not await consent.is_in_beta(db, owner):
            raise HTTPException(403, "not_in_beta", headers=NO_STORE)
        if given.version != text.version:
            raise HTTPException(409, "consent_changed", headers=NO_STORE)
        await consent.give(db, owner, text)
        return await access_of(db, owner, text)


@router.delete("/consent", operation_id="withdrawConsent", status_code=204)
async def withdraw_consent(
    owner: Owner,
    engine: Database,
    service: ReplyService,
    delete_history: Annotated[
        bool, Query(alias="delete_chats", description="Delete all chats as well")
    ] = False,
) -> None:
    """Stop sending anything at once, the replies that are being written as well."""
    async with engine.begin() as db:
        await consent.withdraw(db, owner)
        gone = await delete_chats(db, owner) if delete_history else None
    service.drop(gone or [])
    await service.stop_all(owner)
