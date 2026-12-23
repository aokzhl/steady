"""What a result of a time tool tells, as `time_tool_results` keeps it (spec #142, «Данные»).

A result is written once and never changes. Its values are checked together, not one by one in the
schema of the request: a result that makes no sense must not take the completion of its task, which
the client sends in the same transaction, along with it (spec #144).
"""

import json
from datetime import datetime, timedelta
from functools import cache
from itertools import pairwise
from typing import Annotated, Any, Literal
from zoneinfo import available_timezones

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationError,
)

# `timer` is only of earlier results: no client starts it.
Tool = Literal["pomodoro", "stopwatch", "timer"]
EndReason = Literal["stopped", "owner_completed", "finished"]
Count = Annotated[int, Field(ge=0, le=2**31 - 1)]

Segments = Annotated[
    str,
    Field(
        description="The work and the breaks as JSON, in order and apart from each other; a pause is "
        'what is between them: `[{"kind":"work","started_at":"2026-12-24T09:00:00.000Z",'
        '"ended_at":"2026-12-24T09:25:00.000Z"}]`.'
    ),
]
Plan = Annotated[
    str | None,
    Field(
        description="The settings a pomodoro was started with, a JSON object Focus only keeps; null "
        "for the other tools."
    ),
]

# The most characters of the plan and of the segments: thousands of pauses.
LONGEST_TEXT = 1_000_000


class Segment(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["work", "break"]
    started_at: AwareDatetime
    ended_at: AwareDatetime


stored_segments = TypeAdapter(list[Segment])


@cache
def time_zones() -> set[str]:
    return available_timezones()


def is_plan(value: str | None) -> bool:
    if value is None:
        return True
    try:
        return len(value) <= LONGEST_TEXT and isinstance(json.loads(value), dict)
    except (ValueError, RecursionError):
        return False


def valid_result(row: Any) -> bool:
    """Whether the bounds, the segments, the active time, the pomodoros and the zone go together."""
    start: datetime = row["started_at"]
    end: datetime = row["ended_at"]
    if len(row["segments"]) > LONGEST_TEXT or not is_plan(row["plan"]):
        return False
    try:
        segments = stored_segments.validate_json(row["segments"])
    except ValidationError:
        return False
    # Each moment is not before the one ahead of it.
    moments = [start, *(m for s in segments for m in (s.started_at, s.ended_at)), end]
    if any(later < earlier for earlier, later in pairwise(moments)):
        return False
    work = [s.ended_at - s.started_at for s in segments if s.kind == "work"]
    # The segments have milliseconds, and the active time is in whole seconds.
    rest = sum(work, timedelta()) - timedelta(seconds=row["active_seconds"])
    if not abs(rest) < timedelta(seconds=1):
        return False
    most = len(work) if row["tool"] == "pomodoro" else 0
    if row["full_pomodoros"] > most or (row["plan"] and row["tool"] != "pomodoro"):
        return False
    return row["time_zone"] in time_zones()
