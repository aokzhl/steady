"""What a result of a time tool tells, as `time_tool_results` keeps it (spec #142, «Данные»).

A result is written once and never changes, and a refused one stays on its device for good. So Focus
takes every result that makes sense, and none of its values refuses the request: the completion of its
task, which the client sends in the same transaction, must not go along with it (spec #144). What both
sides agree on is in `contracts/examples/time-tool-results.json`.
"""

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from itertools import pairwise
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    TypeAdapter,
    ValidationError,
    WrapValidator,
)

from focus.task_changes.synced_table import Column, SyncedTable


class Unreadable:
    """The value of a column that is missing or of another type: its result is `invalid`."""


UNREADABLE = Unreadable()


def read_or_mark(value: Any, read: Callable[[Any], Any]) -> Any:
    try:
        return read(value)
    except ValidationError:
        return UNREADABLE


readable = WrapValidator(read_or_mark)
# The default of a column every result has.
required: Any = Field(default_factory=lambda: UNREADABLE)

Id = Annotated[UUID, readable]
OptionalId = Annotated[UUID | None, readable]
Moment = Annotated[AwareDatetime, readable]
# `timer` is only of earlier results: no client starts it.
Tool = Annotated[Literal["pomodoro", "stopwatch", "timer"], readable]
EndReason = Annotated[Literal["stopped", "owner_completed", "finished"], readable]
Count = Annotated[int, Field(ge=0, le=2**31 - 1), readable]
# The last title of the task its device knew. PostgreSQL text holds no NUL.
Caption = Annotated[
    Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            min_length=1,
            max_length=500,
            pattern=r"^[^\x00]*$",
        ),
    ]
    | None,
    readable,
]
# The zone the session began in: its IANA name, or an offset if the device tells no name. Focus only
# keeps it: a device may know a zone before the server does.
SessionZone = Annotated[
    str,
    StringConstraints(max_length=64, pattern=r"^[A-Za-z0-9_+:/-]+$"),
    readable,
]
Segments = Annotated[
    str,
    Field(
        description="The work and the breaks as JSON, in order and apart from each other; a pause is "
        'what is between them: `[{"kind":"work","started_at":"2026-12-24T09:00:00.000Z",'
        '"ended_at":"2026-12-24T09:25:00.000Z"}]`.'
    ),
    readable,
]
Plan = Annotated[
    str | None,
    Field(
        description="The settings a pomodoro was started with, a JSON object Focus only keeps; null "
        "for the other tools."
    ),
    readable,
]

# The most characters of the plan and of the segments: thousands of pauses.
LONGEST_TEXT = 1_000_000
# What every client and PostgreSQL read back, in any time zone.
FIRST, LAST = datetime(2, 1, 1, tzinfo=UTC), datetime(9998, 1, 1, tzinfo=UTC)


class Segment(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    kind: Literal["work", "break"]
    started_at: AwareDatetime
    ended_at: AwareDatetime


stored_segments = TypeAdapter(list[Segment])


def no_constant(name: str) -> Any:
    # Python writes and reads `NaN` and `Infinity`, which are no JSON for the clients.
    raise ValueError(name)


def is_plan(value: str | None) -> bool:
    if value is None:
        return True
    try:
        return len(value) <= LONGEST_TEXT and isinstance(
            json.loads(value, parse_constant=no_constant), dict
        )
    except (ValueError, RecursionError):
        return False


def valid_result(row: Any) -> bool:
    """Whether the values can be read, and the bounds, the segments, the active time and the pomodoros
    go together."""
    if UNREADABLE in row.values():
        return False
    if len(row["segments"]) > LONGEST_TEXT or not is_plan(row["plan"]):
        return False
    try:
        segments = stored_segments.validate_json(row["segments"])
    except ValidationError:
        return False
    # Each moment is not before the one ahead of it.
    inner = [moment for s in segments for moment in (s.started_at, s.ended_at)]
    moments = [FIRST, row["started_at"], *inner, row["ended_at"], LAST]
    if any(later < earlier for earlier, later in pairwise(moments)):
        return False
    work = [s.ended_at - s.started_at for s in segments if s.kind == "work"]
    # The segments have milliseconds, and the active time is in whole seconds.
    rest = sum(work, timedelta()) - timedelta(seconds=row["active_seconds"])
    if not abs(rest) < timedelta(seconds=1):
        return False
    most = len(work) if row["tool"] == "pomodoro" else 0
    return row["full_pomodoros"] <= most and (
        row["plan"] is None or row["tool"] == "pomodoro"
    )


# What the time tools counted: only ever inserted, and it outlives its task (spec #142, «Данные»).
TIME_TOOL_RESULTS = SyncedTable(
    "time_tool_results",
    columns=(
        Column("session_id", Id, default=required),
        Column("tool", Tool, default=required),
        # NULL is a session without a task.
        Column("task_id", OptionalId, default=None),
        Column("occurrence_id", OptionalId, default=None),
        Column("task_title", Caption, default=None),
        Column("started_at", Moment, default=required),
        Column("ended_at", Moment, default=required),
        Column("time_zone", SessionZone, default=required),
        Column("active_seconds", Count, default=required),
        Column("full_pomodoros", Count, default=0),
        Column("end_reason", EndReason, default=required),
        Column("plan", Plan, default=None),
        Column("segments", Segments, default=required),
    ),
    references={"task_id": "tasks", "occurrence_id": "task_occurrences"},
    of_same={"occurrence_id": "task_id"},
    valid=valid_result,
)
