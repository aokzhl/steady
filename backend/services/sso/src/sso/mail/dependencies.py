from collections.abc import Generator
from typing import Annotated

from fastapi import Depends, HTTPException

from sso.core.http import NO_STORE
from sso.mail.outbox import Outbox
from sso.mail.transports import MailTransport, configured_transport


def mail_transport() -> MailTransport | None:
    # FastAPI would take the parameter of `configured_transport` for one of its own.
    return configured_transport()


def shared_outbox(
    transport: Annotated[
        MailTransport | None, Depends(mail_transport, scope="lifespan")
    ],
) -> Generator[Outbox | None]:
    if transport is None:
        yield None
        return
    outbox = Outbox(transport)
    try:
        yield outbox
    finally:
        outbox.close()


async def outbox(
    shared: Annotated[Outbox | None, Depends(shared_outbox, scope="lifespan")],
) -> Outbox:
    if shared is None:
        raise HTTPException(503, "Mail unavailable", headers=NO_STORE)
    return shared


OutboxDependency = Annotated[Outbox, Depends(outbox)]
