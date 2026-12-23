"""The repeat of a task as clients keep it: the text of `tasks.recurrence`.

Focus checks its form and never computes the days it gives: a mark made offline under an earlier
rule is still accepted (spec #141).
"""

import json
from datetime import date
from itertools import pairwise
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    TypeAdapter,
    model_validator,
)

MinuteOfDay = Annotated[int, Field(ge=0, le=1439)]


class RepeatSegment(BaseModel):
    """What the rule gives from a day on, until the next segment of it."""

    model_config = ConfigDict(extra="forbid", strict=True)

    start: Annotated[date, Field(alias="from")]
    # `weekly` is once a week on any day of it; `none` is no repeat from this day on.
    kind: Literal["daily", "weekdays", "days", "weekly", "none"]
    # The days of the week of the kind `days`, 1 is Monday.
    days: (
        Annotated[list[Annotated[int, Field(ge=1, le=7)]], Field(min_length=1)] | None
    ) = None
    # The planned time of every occurrence, in minutes since midnight.
    time: MinuteOfDay | None = None
    # Of the kind `none`: the occurrence of this day, or of the week it is in, stays as a one-off task.
    last: Literal["day", "week"] | None = None

    @model_validator(mode="after")
    def has_days_of_its_kind(self) -> "RepeatSegment":
        if (self.kind == "days") != (self.days is not None):
            raise ValueError("Only the kind `days` names its days")
        if self.days is not None and self.days != sorted(set(self.days)):
            raise ValueError("The days of the week go in their order, each once")
        if self.last is not None and self.kind != "none":
            raise ValueError("Only the end of a series names its last occurrence")
        if self.kind == "none" and self.last is None and self.time is not None:
            raise ValueError(
                "Without an occurrence there is nothing to plan a time for"
            )
        return self


segments = TypeAdapter(Annotated[list[RepeatSegment], Field(min_length=1)])


def valid_rule(value: str) -> str:
    rule = segments.validate_json(value)
    if any(a.start >= b.start for a, b in pairwise(rule)):
        raise ValueError("The segments go by their days")
    if any(segment.last is not None for segment in rule[:-1]):
        raise ValueError("The last occurrence is the one of the last segment")
    # One rule has one text but for its spaces: a client tells two of them apart by it.
    written = [
        s.model_dump(mode="json", by_alias=True, exclude_none=True) for s in rule
    ]
    if written != json.loads(value):
        raise ValueError(
            "A day is written as 2026-12-24, and what is not set is left out"
        )
    return value


Recurrence = Annotated[
    str,
    StringConstraints(max_length=20_000),
    AfterValidator(valid_rule),
    Field(
        description="The segments of the repeat as JSON, by the day each begins on: "
        '`[{"from":"2026-12-24","kind":"days","days":[1,4],"time":540}]`. `kind` is `daily`, '
        "`weekdays`, `days`, `weekly`, once a week on any day of it, or `none`, no repeat from this "
        "day on; `days` are the days of the week from 1, Monday; `time` is in minutes since midnight "
        "and may be left out; `last` of the last `none` is `day` or `week`: the occurrence that stays "
        "as a one-off task."
    ),
]
