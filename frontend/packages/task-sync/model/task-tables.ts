// The registry of synced tables, as the Focus registry (`backend/services/focus/src/focus/
// task_changes/tables/`) describes them. `taskSchema` takes its columns from here, and the upload
// builds Focus operations, expected revisions and unaccepted changes from it: a new column
// or table needs its description here, not new upload code (docs/task-sync.md).

/** How a column is stored on the device; a boolean is an integer 0 or 1 in SQLite. */
export type ColumnKind = 'text' | 'integer' | 'boolean'

export type SyncedGroup = {
  /** The column with the revision of the group, which the Sync Stream brings. */
  revision: string
  /** Columns that change together and are checked by one revision (ADR-0012). */
  columns: readonly string[]
  /**
   * The columns that tell whether two values of the group differ for the user; all by default.
   * A completion made on two devices is the same completion at different moments. `presence` is
   * for a moment alone: the values differ only when one is set and the other is not.
   */
  compare?: readonly string[] | 'presence'
  /** The booleans among them that a row of before their column has as null: that is `false`. */
  flags?: readonly string[]
  /**
   * Whether a change of it that Focus did not accept is given up, so that what Focus holds shows
   * again; by default the local side is kept for the user. For a deletion that no list would show.
   */
  yields?: true
}

export type SyncedTableSpec = {
  /** The columns a row is created with, besides `id` and `owner_id`. */
  columns: Readonly<Record<string, ColumnKind>>
  /** The groups a change is made in; none for a table whose rows are only created and removed. */
  groups: Readonly<Record<string, SyncedGroup>>
  indexes?: Readonly<Record<string, string[]>>
}

export const taskTables = {
  projects: {
    columns: {
      name: 'text',
      // The name of a `ProjectColor`; null is «Без цвета».
      color: 'text',
      archived: 'boolean',
      created_at: 'text',
    },
    groups: {
      name: { revision: 'name_revision', columns: ['name'] },
      color: { revision: 'color_revision', columns: ['color'] },
      archived: { revision: 'archived_revision', columns: ['archived'] },
    },
  },
  tasks: {
    columns: {
      title: 'text',
      // The code of a `TaskPriority`; null is «Без приоритета».
      priority: 'text',
      // The Markdown subset of `task-note.ts`; null is no note.
      note: 'text',
      // A row of `projects`; null is «Без проекта».
      project_id: 'text',
      // The task a subtask belongs to, for good; null is a task of its own.
      parent_id: 'text',
      // The rule of `recurrence.ts` as `storedRule` writes it; null is a one-off task.
      recurrence: 'text',
      // The `PomodoroPlan` as `storedPlan` writes it; null is the one of the parent, or the general one.
      pomodoro_plan: 'text',
      created_at: 'text',
      // ISO 8601 UTC moment of the deletion; null while the task is not deleted.
      deleted_at: 'text',
    },
    groups: {
      title: { revision: 'title_revision', columns: ['title'] },
      priority: { revision: 'priority_revision', columns: ['priority'] },
      note: { revision: 'note_revision', columns: ['note'] },
      project: { revision: 'project_revision', columns: ['project_id'] },
      recurrence: { revision: 'recurrence_revision', columns: ['recurrence'] },
      pomodoro_plan: { revision: 'pomodoro_plan_revision', columns: ['pomodoro_plan'] },
      deleted: { revision: 'deleted_revision', columns: ['deleted_at'], compare: 'presence' },
    },
    indexes: { series: ['recurrence'], parent: ['parent_id'] },
  },
  task_occurrences: {
    columns: {
      task_id: 'text',
      // The occurrence of the parent that an occurrence of a subtask belongs to, and is planned with.
      parent_occurrence_id: 'text',
      // What of its rule an occurrence of a series is of, for good: `day` with the day, `week` with its
      // Monday, `YYYY-MM-DD`; null is one of a one-off task, or the one a task had before it became a
      // series.
      period: 'text',
      source_on: 'text',
      // The time zone of the device that wrote the row, `Asia/Almaty`; null if it is not known.
      time_zone: 'text',
      // `YYYY-MM-DD`; null is «Без даты».
      scheduled_on: 'text',
      // Minutes since midnight; null is no time.
      planned_time: 'integer',
      completed: 'boolean',
      // ISO 8601 UTC moment of the completion; null while not completed.
      completed_at: 'text',
      // A week the user skipped, which is not completed.
      skipped: 'boolean',
    },
    groups: {
      schedule: { revision: 'schedule_revision', columns: ['scheduled_on', 'planned_time'] },
      completed: {
        revision: 'completed_revision',
        columns: ['completed', 'completed_at', 'skipped'],
        compare: ['completed', 'skipped'],
        flags: ['skipped'],
      },
    },
    indexes: {
      day: ['scheduled_on'],
      parent: ['parent_occurrence_id'],
      task: ['task_id'],
      source: ['period', 'source_on'],
      // Apart from the ones of subtasks, which a series has many of.
      own: ['period', 'parent_occurrence_id'],
      done: ['completed_at'],
    },
  },
  labels: {
    columns: {
      name: 'text',
      // The name of a `ProjectColor`; null is «Без цвета».
      color: 'text',
      created_at: 'text',
      // ISO 8601 UTC moment of the deletion; null while the label is not deleted.
      deleted_at: 'text',
    },
    groups: {
      name: { revision: 'name_revision', columns: ['name'] },
      color: { revision: 'color_revision', columns: ['color'] },
      deleted: {
        revision: 'deleted_revision',
        columns: ['deleted_at'],
        compare: 'presence',
        yields: true,
      },
    },
  },
  // One row for each label of a task, with an id made of the pair: see `derived-id.ts`.
  task_labels: {
    columns: { task_id: 'text', label_id: 'text' },
    groups: {},
    indexes: { task: ['task_id'], label: ['label_id'] },
  },
  // One row of each space, see `profile.ts` and `profileId`: every device computes it without a name.
  profiles: {
    columns: { display_name: 'text' },
    groups: {
      display_name: { revision: 'display_name_revision', columns: ['display_name'] },
    },
  },
  // What the time tools counted, see `time-results.ts`: a row is only ever created.
  time_tool_results: {
    columns: {
      session_id: 'text',
      // `TimeTool`.
      tool: 'text',
      // The task and its occurrence; null without a task.
      task_id: 'text',
      occurrence_id: 'text',
      // The last title of the task this device knew.
      task_title: 'text',
      // ISO 8601 UTC moments.
      started_at: 'text',
      ended_at: 'text',
      // The IANA name of the zone the session began in.
      time_zone: 'text',
      active_seconds: 'integer',
      full_pomodoros: 'integer',
      end_reason: 'text',
      // The settings a pomodoro was started with as a JSON object; null for another tool.
      plan: 'text',
      // The work and the breaks as a JSON array.
      segments: 'text',
    },
    groups: {},
    indexes: {
      task: ['task_id'],
      // Both, so that a past period reads the rows of its own alone.
      ended: ['ended_at', 'started_at'],
      occurrence: ['occurrence_id'],
    },
  },
} as const satisfies Record<string, SyncedTableSpec>

export type SyncedTableName = keyof typeof taskTables

/** A value as SQLite holds it. */
export type StoredValue = string | number | null

export function tableSpec(name: string): SyncedTableSpec {
  const spec = (taskTables as Record<string, SyncedTableSpec>)[name]
  if (!spec) throw new Error(`Таблица ${name} не синхронизируется.`)
  return spec
}

/** The groups of `spec` with any of `columns`, in the order of the registry. */
export function groupsOf(spec: SyncedTableSpec, columns: Iterable<string>): string[] {
  const changed = new Set(columns)
  return Object.entries(spec.groups)
    .filter(([, group]) => group.columns.some((column) => changed.has(column)))
    .map(([name]) => name)
}

/** A stored value as Focus takes it: booleans as booleans. */
export function toWire(kind: ColumnKind | undefined, value: unknown): unknown {
  if (value === null || value === undefined) return null
  return kind === 'boolean' ? value === 1 || value === true || value === '1' : value
}

/** A value from Focus as SQLite stores it: booleans as 0 or 1. */
export function toStored(kind: ColumnKind | undefined, value: unknown): StoredValue {
  if (value === null || value === undefined) return null
  if (kind === 'boolean' || typeof value === 'boolean') return value === true || value === 1 ? 1 : 0
  return typeof value === 'number' ? value : String(value)
}

/**
 * Whether `values` show the user something other than `shown` in `group`. Only the columns that
 * tell two values apart (`compare`, all by default) and that `values` holds count: a change may
 * set part of its group.
 */
export function changesGroup(
  group: SyncedGroup,
  shown: Readonly<Record<string, StoredValue>>,
  values: Readonly<Record<string, StoredValue>>,
) {
  const { columns, compare = columns, flags = [] } = group
  const read = (value: StoredValue | undefined, column: string) =>
    compare === 'presence'
      ? (value ?? null) !== null
      : (value ?? (flags.includes(column) ? 0 : null))
  return (compare === 'presence' ? columns : compare)
    .filter((column) => column in values)
    .some((column) => read(shown[column], column) !== read(values[column], column))
}
