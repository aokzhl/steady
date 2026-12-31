"""What the endpoints share: the parts of the running service and how a refusal looks."""

from typing import Annotated, Any

from fastapi import Depends, Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncEngine

from assistant.auth import ErrorDetail
from assistant.consent import ConsentText
from assistant.replies import Replies
from assistant.spending import Spending

NO_STORE = {"Cache-Control": "no-store"}
Responses = dict[int | str, dict[str, Any]]


def refusal(status: int, model: type[BaseModel], description: str) -> Responses:
    """Spelled out, because `model` would describe the refusals of a stream as events, and they are JSON."""
    schema = model.model_json_schema()
    return {
        status: {
            "description": description,
            "content": {"application/json": {"schema": schema}},
        }
    }


UNAUTHORIZED = {
    **refusal(401, ErrorDetail, "Missing or invalid access token"),
    **refusal(503, ErrorDetail, "Identity provider unavailable"),
}


def database(request: Request) -> AsyncEngine:
    return request.app.state.database


def reply_service(request: Request) -> Replies:
    return request.app.state.replies


def spending_service(request: Request) -> Spending:
    return request.app.state.spending


def shown_text(request: Request) -> ConsentText:
    return request.app.state.consent


Database = Annotated[AsyncEngine, Depends(database)]
ReplyService = Annotated[Replies, Depends(reply_service)]
SpendingService = Annotated[Spending, Depends(spending_service)]
ShownText = Annotated[ConsentText, Depends(shown_text)]
