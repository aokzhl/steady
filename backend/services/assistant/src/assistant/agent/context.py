"""What the client tells with a request, and how the model is told of it.

The instructions have only what the service writes itself. What a person or somebody else has written, as the name of
a project, goes beside the message as data (`WithClientData`): there a name that reads like a command has no more
weight than any other text.
"""

import json
from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from functools import cache
from typing import Annotated, Any, Literal
from uuid import UUID
from zoneinfo import available_timezones

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
)
from pydantic_ai import ModelMessage, ModelRequest, RunContext, UserPromptPart
from pydantic_ai.capabilities import AbstractCapability
from pydantic_ai.models import ModelRequestContext

from assistant.agent.history import is_asked
from assistant.tools.common import Time

WEEK_DAYS = [
    "понедельник",
    "вторник",
    "среда",
    "четверг",
    "пятница",
    "суббота",
    "воскресенье",
]


known_zones = cache(available_timezones)


def known_zone(name: str | None) -> str | None:
    """The name stands in the instructions, so it is one of the zones there are or nothing."""
    return name if name in known_zones() else None


class Named(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    name: Annotated[str, StringConstraints(max_length=200)]


class Seen(BaseModel):
    """What the person has open, as the client shows it over the field for a message."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["list", "project", "label", "task", "module"]
    id: Annotated[
        str,
        StringConstraints(min_length=1, max_length=200, pattern=r"^[ -~]+$"),
        Field(description="As the functions take it"),
    ]
    name: Annotated[str, StringConstraints(max_length=1000)]


class ClientContext(BaseModel):
    """The device as it is at the moment of the request."""

    model_config = ConfigDict(extra="forbid")

    today: Annotated[date, Field(description="The calendar day of the device")]
    time: Time
    time_zone: Annotated[
        str | None,
        StringConstraints(max_length=64, pattern=r"^[ -~]*$"),
        AfterValidator(known_zone),
        Field(description="The IANA name, null where it is not known"),
    ]
    projects: Annotated[
        list[Named], Field(max_length=1000, description="The projects that take tasks")
    ]
    labels: Annotated[list[Named], Field(max_length=1000)]
    seen: Annotated[
        Seen | None,
        Field(description="Null when the person has hidden it from the Assistant"),
    ] = None


def data_for(context: ClientContext | None) -> str | None:
    """The projects, the labels and the open screen of the person, for the model to read as data."""
    if context is None:
        return None
    told = context.model_dump(mode="json", include={"projects", "labels", "seen"})
    # No name can end the block it is in.
    text = json.dumps(told, ensure_ascii=False).replace("<", "\\u003c")
    return f"<app_data>\n{text}\n</app_data>"


@dataclass
class WithClientData(AbstractCapability[Any]):
    """Puts the data before the last message of the person in what is sent to the model, and nowhere else."""

    data: str | None

    async def before_model_request(
        self, ctx: RunContext[Any], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        if self.data is not None:
            request_context.messages = _with_data(request_context.messages, self.data)
        return request_context


def _with_data(messages: Sequence[ModelMessage], data: str) -> list[ModelMessage]:
    asked = max(
        (index for index, message in enumerate(messages) if is_asked(message)),
        default=None,
    )
    return [
        replace(message, parts=[UserPromptPart(content=data), *message.parts])
        if index == asked and isinstance(message, ModelRequest)
        else message
        for index, message in enumerate(messages)
    ]


def changing(told: str | None) -> Callable[[RunContext[Any]], str | None]:
    """Instructions that differ between requests: as a function they come after what a provider keeps in its cache."""
    return lambda _: told


def instructions_for(context: ClientContext | None) -> str | None:
    """What the instructions of the agent do not know: the day and the time of the device."""
    if context is None:
        return None
    today = context.today
    # Models are poor at weekdays, and «по понедельникам» needs one.
    days = [today + timedelta(days=after) for after in range(8)]
    monday = today - timedelta(days=today.weekday())
    return "\n".join(
        [
            f"Сегодня {today}, {WEEK_DAYS[today.weekday()]}, {context.time}. "
            f"Часовой пояс: {context.time_zone or 'неизвестен'}.",
            "Ближайшие дни: "
            + ", ".join(
                f"{name}{WEEK_DAYS[day.weekday()]} {day}"
                for name, day in zip(
                    ["завтра – ", "послезавтра – ", *[""] * 6], days[1:], strict=False
                )
            )
            + ".",
            f"Эта неделя – с {monday} по {monday + timedelta(days=6)}, "
            f"прошлая – с {monday - timedelta(days=7)} по {monday - timedelta(days=1)}.",
        ]
    )
