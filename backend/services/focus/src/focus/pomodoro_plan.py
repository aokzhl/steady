"""The pomodoro settings of a task as clients keep them: the text of `tasks.pomodoro_plan`.

Focus checks the form and the limits. Which settings a session goes by, the ones of the task, of its
parent or of the device, only the client knows (spec #142).
"""

import json
from typing import Annotated

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
)


class PlanSettings(BaseModel):
    """The lengths are in minutes."""

    model_config = ConfigDict(extra="forbid", strict=True)

    work: Annotated[int, Field(ge=1, le=180)]
    shortBreak: Annotated[int, Field(ge=1, le=60)]
    longBreak: Annotated[int, Field(ge=1, le=120)]
    intervals: Annotated[int, Field(ge=1, le=99)]
    # After how many full pomodoros the break is the long one.
    longBreakAfter: Annotated[int, Field(ge=1, le=12)]
    autoBreak: bool
    autoNext: bool


def valid_plan(value: str) -> str:
    plan = PlanSettings.model_validate_json(value)
    # One plan has one text: a client tells two of them apart by it.
    if value != json.dumps(plan.model_dump(), separators=(",", ":")):
        raise ValueError("The settings go in their order and without spaces")
    return value


PomodoroPlan = Annotated[
    str,
    StringConstraints(max_length=1_000),
    AfterValidator(valid_plan),
    Field(
        description="The pomodoro settings of the task as JSON, the lengths in minutes: "
        '`{"work":25,"shortBreak":5,"longBreak":15,"intervals":4,"longBreakAfter":4,'
        '"autoBreak":false,"autoNext":false}`, in this order and without spaces.'
    ),
]
