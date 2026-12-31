import re
from typing import Annotated
from uuid import uuid5

from pydantic import AfterValidator, StringConstraints

from focus.task_changes.synced_table import Column, Group, SyncedTable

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

# What an account is called on its devices, one row for each of them. Every device computes it without
# a name, so the first names of two devices are two changes of one row.
PROFILES = SyncedTable(
    "profiles",
    columns=(Column("display_name", DisplayName | None, default=None),),
    groups=(Group("display_name", "display_name_revision", ("display_name",)),),
    row_id=lambda row: uuid5(row["owner_id"], "profile"),
    computed=lambda _row: {"display_name": None},
)
