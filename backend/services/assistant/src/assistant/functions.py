"""The functions that the client carries out: Electron main for the Mac (ADR-0016).

To add one, write its arguments and its result here. The model gets its name, the text under it and its
arguments. The contract tells of it as a webhook, for the call goes from the service to the client, so the
types of the client are made of it and do not compile until the client carries it out.

A function named `propose_*` shows a card and waits for the person; any other one runs at once.
"""

from inspect import getdoc
from typing import Annotated, Literal, get_type_hints
from uuid import UUID

from fastapi import APIRouter
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field
from pydantic_ai import ToolDefinition

webhooks = APIRouter()

Day = Annotated[
    str, Field(pattern=r"^\d{4}-\d\d-\d\d$", description="День, ГГГГ-ММ-ДД")
]
Time = Annotated[
    str, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$", description="Время, ЧЧ:ММ")
]
WeekDay = Annotated[int, Field(ge=1, le=7)]


class Arguments(BaseModel):
    """What the model writes: a field it makes up is an error it is told of."""

    model_config = ConfigDict(extra="forbid")


class Repeat(Arguments):
    kind: Annotated[
        Literal["daily", "weekdays", "days", "weekly"],
        Field(
            description="daily – каждый день, weekdays – по будням, days – по дням недели из days, "
            "weekly – раз в неделю в любой день. Других повторов нет."
        ),
    ]
    days: Annotated[
        list[WeekDay],
        Field(
            max_length=7,
            description="Только для kind = days: 1 – понедельник, 7 – воскресенье",
        ),
    ] = []


class NewTask(Arguments):
    title: Annotated[
        str, Field(max_length=500, description="Коротко, без дня и времени")
    ]
    day: Annotated[
        Day | None, Field(description="null – без даты. Повтору день нужен: он первый")
    ] = None
    time: Annotated[Time | None, Field(description="Только вместе с днём")] = None
    project: Annotated[
        UUID | None, Field(description="id проекта; null – «Входящие»")
    ] = None
    labels: Annotated[list[UUID], Field(max_length=50, description="id меток")] = []
    repeat: Repeat | None = None
    subtasks: Annotated[
        list[str], Field(max_length=50, description="Названия подзадач")
    ] = []


class ProposeCreate(Arguments):
    tasks: Annotated[list[NewTask], Field(min_length=1, max_length=50)]


class CreatedSubtask(BaseModel):
    id: UUID
    title: str


class CreatedTask(BaseModel):
    """A task as the person has added it, with what they have corrected in the card."""

    id: UUID
    title: str
    day: Day | None
    time: Time | None
    project: UUID | None
    labels: list[UUID]
    repeat: Repeat | None
    subtasks: list[CreatedSubtask]


class Cancelled(BaseModel):
    """The person has declined the Proposal, or written instead of deciding: nothing is changed."""

    status: Literal["cancelled"]
    closed_by_message: bool = False


class TasksCreated(BaseModel):
    status: Literal["applied"]
    tasks: list[CreatedTask]


@webhooks.post("propose_create", operation_id="proposeCreate")
def propose_create(arguments: ProposeCreate) -> TasksCreated | Cancelled:
    """Предложить новые задачи. Человек видит карточку, правит её и добавляет задачи сам.

    До его решения ничего не создано. В ответе – то, что он добавил на деле, или отказ.
    """
    raise NotImplementedError("The client carries it out")


def described(route: APIRoute) -> ToolDefinition:
    arguments: type[BaseModel] = get_type_hints(route.endpoint)["arguments"]
    return ToolDefinition(
        name=route.path,
        description=getdoc(route.endpoint),
        parameters_json_schema=arguments.model_json_schema(),
    )


CLIENT_FUNCTIONS = [
    described(route) for route in webhooks.routes if isinstance(route, APIRoute)
]
