"""The registry of synced tables: what `POST /task-changes` accepts for each of them.

A synced table or column joins by its description here, a migration and a Sync Stream query;
the engine in `focus.task_changes.service` has no code of its own per table (docs/task-sync.md).
"""

import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import KW_ONLY, dataclass, field
from datetime import date, datetime
from types import EllipsisType
from typing import Annotated, Any, Literal
from uuid import UUID, uuid5

from pydantic import AfterValidator, AwareDatetime, StringConstraints

from focus.task_changes.pomodoro_plan import PomodoroPlan
from focus.task_changes.recurrence import MinuteOfDay, Recurrence
from focus.task_changes.tables.time_results import (
    Caption,
    Count,
    EndReason,
    Id,
    Moment,
    OptionalId,
    Plan,
    Segments,
    SessionZone,
    Tool,
    required,
    valid_result,
)

Row = Mapping[str, Any]


@dataclass(frozen=True)
class Column:
    """A column the client creates a row with (`put`)."""

    name: str
    type: Any
    """The type of its value; Pydantic validates it and OpenAPI describes it."""
    _: KW_ONLY
    default: Any | EllipsisType = ...
    """The value of a `put` without the column; `...` makes the column required, and a `put` without it
    ends the whole request with `422`."""
    server: Callable[[Row, datetime], Any] | None = None
    """The value Focus sets when an operation omits the column, from the row and the moment
    of acceptance. Operations of earlier clients stay valid without the column."""


@dataclass(frozen=True)
class Group:
    """Columns that change together and are checked by one revision (ADR-0012)."""

    name: str
    """The key of the group in `expected` and in the revisions of an answer."""
    revision: str
    """The column with the version of the row in which the group last changed."""
    columns: tuple[str, ...]
    _: KW_ONLY
    compare: tuple[str, ...] | None = None
    """The columns that tell two values of the group apart when a `put` meets the row another device
    created (`computed`); all by default. A mark of one day on two devices is the same mark at
    different moments."""
    valid: Callable[[Row], bool] = lambda _row: True
    """Whether the values of the group make sense together; otherwise `invalid`."""
    agrees: str | None = None
    """An SQL condition between the values of the row and the rows it refers to, checked when the group
    changes. Another device may have changed these rows meanwhile, so otherwise it is a conflict: the row
    stays as it is, and its other groups still change."""

    def same(self, a: Row, b: Row) -> bool:
        return all(a[name] == b[name] for name in self.compare or self.columns)


@dataclass(frozen=True)
class SyncedTable:
    """A table of account rows: every row has `id` and `owner_id`, and `version` if it has groups."""

    name: str
    columns: tuple[Column, ...]
    groups: tuple[Group, ...] = ()
    """Without groups a row is never changed: a `patch` is `invalid`, and so is a `delete` that
    the table does not allow."""
    references: Mapping[str, str] = field(default_factory=dict)
    """Columns that name a row of another table of the same account."""
    undeleted: Mapping[str, str] = field(default_factory=dict)
    """The ones of `references` that take only a row that is not deleted, with the column of its
    deletion."""
    of_same: Mapping[str, str] = field(default_factory=dict)
    """The ones of `references` that take only a row with the same value of a column both tables have,
    as an occurrence of the task the row is of."""
    row_id: Callable[[Row], UUID | None] | None = None
    """The only id a row can have, when it comes from its data and its `owner_id`; another one is
    `invalid`. None lets a row have any."""
    valid: Callable[[Row], bool] = lambda _row: True
    """Whether the values of different groups and fixed columns make sense together; otherwise
    `invalid`."""
    agrees: str | None = None
    """An SQL condition between a new row, whose values are its parameters, and the rows it
    refers to; otherwise `invalid`. It is about columns that never change."""
    delete: bool = False
    """Whether a client may delete its rows for good, as undoing a creation does (#153)."""
    computed: Callable[[Row], Row | None] = lambda _row: None
    """The values of the groups of a row that every device computes until one of them changes it, as an
    occurrence of a series or of a subtask; None for a row that begins with its creation. A `put`
    of a computed row is a change of these values, made on revision 1: so devices that change one
    row offline make one row, and what each of them left as computed is not taken for its choice."""

    def column(self, name: str) -> Column:
        return next(column for column in self.columns if column.name == name)

    def known_to(self, name: str, sent: Iterable[str]) -> bool:
        """Whether the client knows the value of `name`: it sent it or Focus never sets it."""
        return name in sent or self.column(name).server is None


# PostgreSQL text holds no NUL.
Title = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=500, pattern=r"^[^\x00]*$"
    ),
]
# The Markdown subset the clients edit; Focus keeps it as text.
Note = Annotated[str, StringConstraints(max_length=50_000, pattern=r"^[^\x00]*$")]
Priority = Literal["highest", "high", "medium", "low", "lowest"]
ProjectName = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=200, pattern=r"^[^\x00]*$"
    ),
]
LabelName = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[^\x00]*$"
    ),
]
# A character that shows: none of `unseen` in task-sync/model/profile.ts.
VISIBLE = re.compile(
    "[^\u0000-\u0020\u007f-\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5"
    "\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164"
    "\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\U000e0000-\U000e0fff]"
)


def shown_name(name: str) -> str:
    if not VISIBLE.search(name):
        raise ValueError("The name has nothing to see.")
    return name


# What the user calls themselves; a name with nothing to see is NULL.
DisplayName = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=48, pattern=r"^[^\x00]*$"
    ),
    AfterValidator(shown_name),
]
# The colours of the design tokens `project-*`, without the prefix.
Color = Literal["studio", "personal", "learning", "violet", "rose", "teal", "amber"]
# The name of a time zone as the device gives it, `Asia/Almaty`; Focus only keeps it.
TimeZone = Annotated[
    str, StringConstraints(min_length=1, max_length=64, pattern=r"^[ -~]+$")
]


def occurrence_id(row: Row) -> UUID | None:
    """The only id of an occurrence of a subtask, from the one of its parent, or of a series, from
    its day; None for the one of a one-off task."""
    if row["parent_occurrence_id"]:
        return uuid5(row["task_id"], str(row["parent_occurrence_id"]))
    if row["period"]:
        return uuid5(row["task_id"], f"{row['period']}/{row['source_on']}")
    return None


def valid_occurrence(row: Row) -> bool:
    source = row["source_on"]
    if row["period"] is None:
        # A subtask is planned with its parent, and is not skipped.
        own = (row["scheduled_on"], row["planned_time"], row["skipped"] or None)
        return source is None and not (row["parent_occurrence_id"] and any(own))
    # The time of an occurrence of a series is the one of the rule. Without a day is a week whose day is
    # not chosen, or the last occurrence of a series that ended, as a one-off task.
    if source is None or row["planned_time"] is not None or row["parent_occurrence_id"]:
        return False
    # Only a week is skipped, and its first day names it.
    return source.isoweekday() == 1 if row["period"] == "week" else not row["skipped"]


def computed_occurrence(row: Row) -> Row | None:
    """Until something is done with an occurrence of a series, or with the one a subtask has for it, no
    device has a row of it."""
    if row["period"] is None and row["parent_occurrence_id"] is None:
        return None
    return {
        # Nobody chose a day of the week yet, and a subtask is planned with its parent.
        "scheduled_on": row["source_on"] if row["period"] == "day" else None,
        "planned_time": None,
        "completed": False,
        "completed_at": None,
        "skipped": False,
    }


# The occurrence of a week is planned for a day of it, until the series ends with it: then it is a
# one-off task and goes to any day.
WITHIN_ITS_WEEK = """
    CAST(:period AS text) IS DISTINCT FROM 'week' OR CAST(:scheduled_on AS date) IS NULL
    OR CAST(:scheduled_on AS date) - CAST(:source_on AS date) BETWEEN 0 AND 6
    OR (SELECT rule ->> 'last' = 'week'
            AND CAST(rule ->> 'from' AS date) - CAST(:source_on AS date) BETWEEN 0 AND 6
        FROM (SELECT CAST(recurrence AS jsonb) -> -1 AS rule FROM tasks WHERE id = :task_id) AS t)
"""


TASK_TABLES = (
    SyncedTable(
        "projects",
        columns=(
            Column("name", ProjectName),
            # NULL is «Без цвета».
            Column("color", Color | None, default=None),
            Column("archived", bool, default=False),
            Column(
                "created_at",
                AwareDatetime,
                default=None,
                server=lambda _row, now: now,
            ),
        ),
        groups=(
            Group("name", "name_revision", ("name",)),
            Group("color", "color_revision", ("color",)),
            Group("archived", "archived_revision", ("archived",)),
        ),
    ),
    SyncedTable(
        "tasks",
        columns=(
            Column("title", Title),
            # NULL is «Без приоритета».
            Column("priority", Priority | None, default=None),
            # NULL is no note.
            Column("note", Note | None, default=None),
            # NULL is «Без проекта», the group «Входящие».
            Column("project_id", UUID | None, default=None),
            # The task a subtask belongs to, for good; NULL is a task of its own.
            Column("parent_id", UUID | None, default=None),
            # NULL is a one-off task.
            Column("recurrence", Recurrence | None, default=None),
            # NULL is the settings of the parent, or the general ones of the device.
            Column("pomodoro_plan", PomodoroPlan | None, default=None),
            Column(
                "created_at",
                AwareDatetime,
                default=None,
                server=lambda _row, now: now,
            ),
            # The moment of the deletion; NULL is a task that is not deleted.
            Column("deleted_at", AwareDatetime | None, default=None),
        ),
        groups=(
            Group("title", "title_revision", ("title",)),
            Group("priority", "priority_revision", ("priority",)),
            Group("note", "note_revision", ("note",)),
            Group("project", "project_revision", ("project_id",)),
            Group("recurrence", "recurrence_revision", ("recurrence",)),
            Group("pomodoro_plan", "pomodoro_plan_revision", ("pomodoro_plan",)),
            # «Удалённые» and its restoration: a change like any other, not a `delete`.
            Group("deleted", "deleted_revision", ("deleted_at",)),
        ),
        references={"project_id": "projects", "parent_id": "tasks"},
        # A subtask is in the project of its parent and repeats with it.
        valid=lambda row: (
            row["parent_id"] is None
            or (row["project_id"] is None and row["recurrence"] is None)
        ),
        # There is one level of them.
        agrees="NOT EXISTS (SELECT 1 FROM tasks"
        " WHERE id = :parent_id AND parent_id IS NOT NULL)",
        delete=True,
    ),
    SyncedTable(
        "task_occurrences",
        columns=(
            Column("task_id", UUID),
            # The occurrence of the parent an occurrence of a subtask belongs to.
            Column("parent_occurrence_id", UUID | None, default=None),
            # The day of the rule an occurrence of a series is of, or the Monday of its week, for good;
            # NULL is of a one-off task, or the one a task had before it became a series.
            Column("period", Literal["day", "week"] | None, default=None),
            Column("source_on", date | None, default=None),
            # Of the device that wrote the row.
            Column("time_zone", TimeZone | None, default=None),
            # «Без даты» and «без времени».
            Column("scheduled_on", date | None, default=None),
            Column("planned_time", MinuteOfDay | None, default=None),
            Column("completed", bool, default=False),
            # A completion from a client that does not know the moment is made at acceptance.
            Column(
                "completed_at",
                AwareDatetime | None,
                default=None,
                server=lambda row, now: now if row["completed"] else None,
            ),
            # A week the user skipped, which is not done. A client that does not know it marks the
            # occurrence over it.
            Column(
                "skipped",
                bool,
                default=False,
                server=lambda row, _now: (
                    bool(row.get("skipped")) and not row["completed"]
                ),
            ),
        ),
        groups=(
            # A time of day means nothing without a day.
            Group(
                "schedule",
                "schedule_revision",
                ("scheduled_on", "planned_time"),
                valid=lambda row: (
                    row["planned_time"] is None or row["scheduled_on"] is not None
                ),
                agrees=WITHIN_ITS_WEEK,
            ),
            Group(
                "completed",
                "completed_revision",
                ("completed", "completed_at", "skipped"),
                compare=("completed", "skipped"),
                valid=lambda row: (
                    row["completed"] == (row["completed_at"] is not None)
                    and not (row["completed"] and row["skipped"])
                ),
            ),
        ),
        references={"task_id": "tasks", "parent_occurrence_id": "task_occurrences"},
        valid=valid_occurrence,
        # Two devices that make the occurrence of one subtask or of one day make one row.
        row_id=occurrence_id,
        # The parent of the occurrence is one of the parent of the task; both or none have it.
        agrees="(SELECT parent_id FROM tasks WHERE id = :task_id) IS NOT DISTINCT FROM"
        " (SELECT task_id FROM task_occurrences WHERE id = :parent_occurrence_id)",
        delete=True,
        computed=computed_occurrence,
    ),
    SyncedTable(
        "labels",
        columns=(
            Column("name", LabelName),
            # NULL is «Без цвета».
            Column("color", Color | None, default=None),
            Column(
                "created_at",
                AwareDatetime,
                default=None,
                server=lambda _row, now: now,
            ),
            # The moment of the deletion. The row stays, so undoing it brings the same label back.
            Column("deleted_at", AwareDatetime | None, default=None),
        ),
        groups=(
            Group("name", "name_revision", ("name",)),
            Group("color", "color_revision", ("color",)),
            Group("deleted", "deleted_revision", ("deleted_at",)),
        ),
    ),
    # A link is only created and deleted. Its id comes from the pair, so two devices that give
    # a task the same label make one link.
    SyncedTable(
        "task_labels",
        columns=(Column("task_id", UUID), Column("label_id", UUID)),
        references={"task_id": "tasks", "label_id": "labels"},
        undeleted={"label_id": "deleted_at"},
        row_id=lambda row: uuid5(row["task_id"], str(row["label_id"])),
        delete=True,
    ),
    # What the time tools counted: only ever inserted, and it outlives its task (spec #142, «Данные»).
    SyncedTable(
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
    ),
    # What an account is called on its devices, one row for each of them. Every device computes it without
    # a name, so the first names of two devices are two changes of one row.
    SyncedTable(
        "profiles",
        columns=(Column("display_name", DisplayName | None, default=None),),
        groups=(Group("display_name", "display_name_revision", ("display_name",)),),
        row_id=lambda row: uuid5(row["owner_id"], "profile"),
        computed=lambda _row: {"display_name": None},
    ),
)
