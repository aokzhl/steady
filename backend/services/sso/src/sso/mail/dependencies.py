from typing import Annotated

from fastapi import Depends, HTTPException, Request

from sso.core.http import NO_STORE
from sso.mail.outbox import Outbox


async def outbox(request: Request) -> Outbox:
    ready = request.app.state.outbox
    if ready is None:
        raise HTTPException(503, "Mail unavailable", headers=NO_STORE)
    return ready


OutboxDependency = Annotated[Outbox, Depends(outbox)]
