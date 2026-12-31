"""What the functions of several topics share."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Day = Annotated[
    str, Field(pattern=r"^\d{4}-\d\d-\d\d$", description="День, ГГГГ-ММ-ДД")
]
Time = Annotated[
    str, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$", description="Время, ЧЧ:ММ")
]
Priority = Literal["highest", "high", "medium", "low", "lowest"]

TaskReference = Annotated[
    str,
    Field(
        pattern=r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(@(week-)?\d{4}-\d\d-\d\d)?$",
        description="id задачи из результата функции или из seen, слово в слово. "
        "После @ – день или неделя повтора",
    ),
]


class Arguments(BaseModel):
    """What the model writes: a field it makes up is an error it is told of."""

    model_config = ConfigDict(extra="forbid")


class Cancelled(BaseModel):
    """The person has declined the Proposal, or written instead of deciding: nothing is changed."""

    status: Literal["cancelled"]
    closed_by_message: bool = False


class Shown(BaseModel):
    status: Literal["shown"]
