"""What the endpoints share: how a refusal looks."""

from typing import Any

from pydantic import BaseModel

NO_STORE = {"Cache-Control": "no-store"}
Responses = dict[int | str, dict[str, Any]]


class ErrorDetail(BaseModel):
    detail: str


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
