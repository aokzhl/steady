"""The registry of synced tables: what `POST /task-changes` accepts for each of them.

A synced table or column joins by its description here, a migration and a Sync Stream query;
the engine in `focus.task_changes.service` has no code of its own per table (docs/task-sync.md).
"""

from focus.task_changes.tables import tasks
from focus.task_changes.tables.profiles import PROFILES
from focus.task_changes.tables.time_results import TIME_TOOL_RESULTS

# The contract lists the operations in this order.
TASK_TABLES = (*tasks.TABLES, TIME_TOOL_RESULTS, PROFILES)
