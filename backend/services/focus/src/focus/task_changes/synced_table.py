"""How a synced table describes itself to the engine in `focus.task_changes.service`."""

from collections.abc import Callable, Iterable, Mapping
from dataclasses import KW_ONLY, dataclass, field
from datetime import datetime
from types import EllipsisType
from typing import Any
from uuid import UUID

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
