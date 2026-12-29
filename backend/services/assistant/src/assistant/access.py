"""Whether an account may use the Assistant: its place on the list of the beta and its consent."""

from dataclasses import asdict
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncConnection

from assistant import consent
from assistant.auth import Owner, verified_owner
from assistant.consent import ConsentText
from assistant.endpoints import (
    NO_STORE,
    UNAUTHORIZED,
    Database,
    ReplyService,
    ShownText,
    refusal,
)
from assistant.past_chats import delete_chats

router = APIRouter(dependencies=[Depends(verified_owner)], responses=UNAUTHORIZED)


class ShownConsent(BaseModel):
    """The text to agree to. A client shows it as it is, under headings of its own."""

    version: str
    recipients: list[str]
    purpose: str
    sent: str
    recipients_note: str
    changes: str
    summary: Annotated[str, Field(description="All of it in a line, for the settings")]


class Access(BaseModel):
    in_beta: bool
    consent_given: Annotated[
        bool,
        Field(description="Whether the account has agreed to exactly this text"),
    ]
    consent: ShownConsent


class GivenConsent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: Annotated[
        str, Field(max_length=64, description="The version the person was shown")
    ]


class NotInBeta(BaseModel):
    detail: Literal["not_in_beta"]


class ConsentChanged(BaseModel):
    detail: Literal["consent_changed"]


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
