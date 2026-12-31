"""Whether an account may use the Assistant: its place on the list of the beta and its consent."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from assistant.access import service
from assistant.access.schemas import (
    Access,
    ConsentChanged,
    GivenConsent,
    NotInBeta,
)
from assistant.chats.dependencies import ReplyService
from assistant.consent.dependencies import ShownText
from assistant.core.auth import Owner, verified_owner
from assistant.core.database import Database
from assistant.core.http import NO_STORE, UNAUTHORIZED, refusal

router = APIRouter(dependencies=[Depends(verified_owner)], responses=UNAUTHORIZED)


@router.get("/access", operation_id="getAccess")
async def get_access(
    owner: Owner, engine: Database, text: ShownText, response: Response
) -> Access:
    response.headers.update(NO_STORE)
    return await service.access_of(engine, owner, text)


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
    return await service.give_consent(engine, owner, text, given.version)


@router.delete("/consent", operation_id="withdrawConsent", status_code=204)
async def withdraw_consent(
    owner: Owner,
    engine: Database,
    replies: ReplyService,
    delete_history: Annotated[
        bool, Query(alias="delete_chats", description="Delete all chats as well")
    ] = False,
) -> None:
    """Stop sending anything at once, the replies that are being written as well."""
    await service.withdraw_consent(engine, replies, owner, delete_history)
