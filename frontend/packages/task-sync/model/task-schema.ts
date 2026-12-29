import { column, Schema, Table } from '@powersync/common'

import type { TaskLabel } from './label.ts'
import type { TaskProject } from './project.ts'
import type { PomodoroPlan } from './pomodoro.ts'
import type { SeriesPlace } from './series.ts'
import type { TaskPriority } from './task-priority.ts'
import { taskTables, type ColumnKind, type SyncedTableSpec } from './task-tables.ts'

const columnOf = (kind: ColumnKind) => (kind === 'text' ? column.text : column.integer)

/**
 * A synced table: the columns of its registry entry and the revision of each group, as the
 * Focus Sync Stream selects them. Writes carry their operation in `_metadata`, which reaches
 * the upload queue only.
 */
function syncedTable({ columns, groups, indexes }: SyncedTableSpec, local = false) {
  return new Table(
    {
      owner_id: column.text,
      ...Object.fromEntries(Object.entries(columns).map(([name, kind]) => [name, columnOf(kind)])),
      ...Object.fromEntries(
        Object.values(groups).map(({ revision }) => [revision, column.integer]),
      ),
    },
    {
      ...(indexes ? { indexes: { ...indexes } } : {}),
      // PowerSync does not allow `_metadata` on a local-only table, nor needs it there.
      ...(local ? { localOnly: true } : { trackMetadata: true }),
    },
  )
}

/**
 * The place the user left the space at, in the file of the guest and of each account: one local
 * row, never sent. See `view-state.ts`.
 */
const viewStateTable = new Table(
  {
    module: column.text,
    list: column.text,
    // The project whose list is open instead of `list`.
    project: column.text,
    // The label whose list is open instead of `list`.
    label: column.text,
    // The filter: its period, the ids of its labels as a JSON array and their condition.
    period: column.text,
    filter_labels: column.text,
    filter_match: column.text,
    occurrence: column.text,
    // The task and what of its rule an occurrence of a series is of, which may have no row; a null
    // period is `day`.
    occurrence_task: column.text,
    occurrence_period: column.text,
    occurrence_day: column.text,
    // The subtask and the occurrence of its parent, if the selected one is of a subtask: the columns
    // before are of the parent then.
    occurrence_child: column.text,
    occurrence_parent: column.text,
    sidebar_hidden: column.integer,
    details_hidden: column.integer,
    // The id of the open chat with the Assistant.
    chat: column.text,
    // Whether the account may use the Assistant and has consented, as the service last told: `on` or `off`.
    assistant: column.text,
    // The ids of the tasks whose subtasks show, as a JSON array.
    expanded: column.text,
    // The month (`YYYY-MM`) and the open day of the calendar, null for the one of today and for none.
    calendar_month: column.text,
    calendar_day: column.text,
    calendar_completed: column.integer,
    // The groups beside the month that are folded, as a JSON array.
    calendar_folded: column.text,
    // The tool chosen in «Фокус».
    focus_tool: column.text,
    // «Отчёт»: the period with a day of it, null for the one of today, the view, what its rows are of and
    // the filter: the tool, the project, the ids of the labels as a JSON array and their condition.
    report_period: column.text,
    report_day: column.text,
    report_view: column.text,
    report_tool: column.text,
    report_group: column.text,
    report_project: column.text,
    report_labels: column.text,
    report_match: column.text,
  },
  { localOnly: true },
)

/** The draft of «Новая задача», one local row, never sent. See `task-draft.ts`. */
const taskDraftTable = new Table(
  {
    title: column.text,
    priority: column.text,
    note: column.text,
    project_id: column.text,
    // The ids of the labels as a JSON array.
    labels: column.text,
    scheduled_on: column.text,
    planned_time: column.integer,
    // The `Repeat` as JSON; null is none.
    repeat: column.text,
    // The `PomodoroPlan` as JSON; null is the general one.
    pomodoro_plan: column.text,
    // The subtasks as a JSON array, and the title being typed for the next one.
    children: column.text,
    new_child: column.text,
  },
  { localOnly: true },
)

/**
 * The active session of a time tool, one local row, never sent; see `service/time-tools.ts`. Its end removes
 * the row and writes the result in one transaction.
 */
const timeSessionTable = new Table(
  {
    /** The `TimeSession` as JSON. */
    state: column.text,
    /** The ISO 8601 UTC moment up to which the time is known: written each second while it runs. */
    checkpoint_at: column.text,
    /** What the clocks of the device said then, a `ClockReading` as JSON; null from an earlier version. */
    clock: column.text,
  },
  { localOnly: true },
)

/**
 * The settings of the pomodoros of a space with the count of full ones towards the long break, one local
 * row, never sent; see `service/pomodoro-settings.ts`. The lengths are in minutes.
 */
const pomodoroSettingsTable = new Table(
  {
    work: column.integer,
    short_break: column.integer,
    long_break: column.integer,
    intervals: column.integer,
    long_break_after: column.integer,
    auto_break: column.integer,
    auto_next: column.integer,
    cycle: column.integer,
  },
  { localOnly: true },
)

/**
 * The moves of a guest into an account (spec #145), local, never sent; see `service/guest-import.ts`. The file of
 * the guest has the one that goes on, with the id of its account, and the file of the account the last one
 * it took.
 */
const guestImportsTable = new Table(
  {
    account: column.text,
    /** The ids of the rows the account took, by the tables, as JSON. */
    taken: column.text,
    /** Whether the general pomodoro settings came too. */
    settings: column.integer,
    /** Counts the writes that make the ones before them sure to be on the disk. */
    checks: column.integer,
  },
  { localOnly: true },
)

/**
 * What the user decided about the Proposals of the Assistant, local, never sent; see `service/proposals.ts`. A
 * decision is written in one transaction with what it changes.
 */
const proposalsTable = new Table(
  {
    /** The `ProposalResult` as JSON; null for one that waits again after «Отменить». */
    result: column.text,
    /** Counts the decisions. */
    version: column.integer,
    /** The version the service of the Assistant has heard of. */
    told: column.integer,
    /** The `ProposedChange` of the card as JSON, where the call of the model alone does not tell it. */
    shown: column.text,
    /** The theme before a change that is being made, with the new one, as JSON: see `service/theme-change.ts`. */
    theme: column.text,
  },
  { localOnly: true },
)

export const taskSchema = new Schema({
  ...Object.fromEntries(
    Object.entries(taskTables).map(([name, spec]) => [name, syncedTable(spec)]),
  ),
  // Group changes of this device, local only: the last one of each group of a row and the
  // ones a queued change was made on. `field` names the group. See `service/field-changes.ts`.
  field_changes: new Table(
    {
      row_id: column.text,
      field: column.text,
      sequence: column.integer,
      status: column.text,
      revision: column.integer,
    },
    { localOnly: true, indexes: { field: ['row_id', 'field', 'sequence'] } },
  ),
  // Local only: changes Focus finally refused or found in conflict. A change of a group keeps
  // the local values of the group, the reason and, for a conflict, Focus's values and their
  // revision. A refused creation keeps a copy of the row (`field_group` null), whose synced row
  // the next checkpoint removes. See `service/unaccepted-changes.ts`.
  unaccepted_changes: new Table(
    {
      row_table: column.text,
      row_id: column.text,
      field_group: column.text,
      reason: column.text,
      /** JSON object of the local values as SQLite stores them. */
      local_values: column.text,
      /** JSON object of the values Focus holds, for a conflict. */
      confirmed_values: column.text,
      confirmed_revision: column.integer,
    },
    { localOnly: true, indexes: { row: ['row_id'] } },
  ),
  view_state: viewStateTable,
  task_draft: taskDraftTable,
  time_session: timeSessionTable,
  pomodoro_settings: pomodoroSettingsTable,
  guest_imports: guestImportsTable,
  proposals: proposalsTable,
})

/**
 * The schema of the guest's file: the synced tables with the same names and columns, local only.
 * Nothing of it reaches the upload queue, and it has no record of changes for Focus. The rows
 * have no owner (`owner_id` null) until the guest's tasks move into an account (#145).
 */
export const guestTaskSchema = new Schema({
  ...Object.fromEntries(
    Object.entries(taskTables).map(([name, spec]) => [name, syncedTable(spec, true)]),
  ),
  view_state: viewStateTable,
  task_draft: taskDraftTable,
  time_session: timeSessionTable,
  pomodoro_settings: pomodoroSettingsTable,
  guest_imports: guestImportsTable,
  proposals: proposalsTable,
})

/** Why Focus finally did not accept a change: no such row of the account, or invalid data. */
export type RefusalReason = 'refused' | 'invalid'

/** A group of fields that changes apart from the completion; see `task-tables.ts`. */
export type EditedField =
  | 'title'
  | 'priority'
  | 'note'
  | 'project'
  | 'schedule'
  | 'recurrence'
  | 'pomodoro_plan'
  | 'deleted'

/** How far this device's changes of a task got on their way to Focus. */
export type TaskDelivery =
  /** A guest task: it stays on this device and is never sent. */
  | { state: 'local' }
  /** Focus holds every change and this device has the checkpoint with them. */
  | { state: 'confirmed' }
  /** A change waits in the upload queue or for the checkpoint that includes it. */
  | { state: 'pending' }
  /** A change waits because the device session is closed; it leaves after a sign-in. */
  | { state: 'signInRequired' }
  /** Focus finally refused a change; the task keeps the local value. */
  | {
      state: 'rejected'
      reason: RefusalReason
      /** Set when only a change of this field was refused; the other fields are still sent. */
      group?: EditedField
    }
  /**
   * Focus holds another completion made on another device; the task keeps the local value. `skipped` is
   * set when it was skipped there.
   */
  | { state: 'conflict'; confirmed: boolean; skipped?: true }
  /**
   * Focus holds another title, priority, note, project, repeat, pomodoro plan, day or time made on another device; the task
   * keeps the local one, and later changes of the field on this device change it. The others are still sent.
   */
  | { state: 'conflict'; group: Exclude<EditedField, 'deleted'> }
  /**
   * The task was deleted here and restored on another device, or the other way round; the task
   * stays as this device left it. `deleted` tells whether Focus holds it deleted.
   */
  | { state: 'conflict'; group: 'deleted'; deleted: boolean }

/** A task occurrence on the requested day, with the title of its task. */
export type TaskOccurrence = {
  id: string
  taskId: string
  title: string
  /** The priority of the task; null is «Без приоритета». */
  priority?: TaskPriority | null
  /** The project of the task; null is «Без проекта». */
  project?: TaskProject | null
  /** The labels of the task in the order of the sidebar. */
  labels?: readonly TaskLabel[]
  /** The completion this device shows: its own change while Focus has not accepted it. */
  completed: boolean
  /** Whether the user skipped the week: it is neither open nor completed. Only a week is skipped. */
  skipped?: boolean
  delivery: TaskDelivery
  /** The planned day, `YYYY-MM-DD`; null is «Без даты», and for a week that its day is not chosen. */
  scheduledOn?: string | null
  /**
   * The planned time in minutes since midnight; null is no time. The one of a series is the same for
   * its occurrences.
   */
  plannedTime?: number | null
  /** The ISO 8601 moment of the completion, if completed and known. */
  completedAt?: string | null
  /** The ISO 8601 moment its task was moved to «Удалённые»; null while it is not deleted. */
  deletedAt?: string | null
  /** What the occurrence of a repeating task is of; null for a one-off task. See `repeatOf`. */
  series?: SeriesPlace | null
  /**
   * What the last occurrence of a series that ended was of: it is a one-off task now (Q8 (#136)), with
   * `series` null. Null for any other occurrence.
   */
  ended?: SeriesPlace | null
  /** What a subtask belongs to: its project, day, time and `series` are the ones of it; null otherwise. */
  parent?: TaskParent | null
  /**
   * Whether a time tool counted time for it, or its session is on, on this device: an occurrence of a
   * series stays then on its day, whatever becomes of the rule. Set only when it is so.
   */
  worked?: boolean
  /** The subtasks in the order they were added, but the ones deleted apart from the task. */
  children?: readonly TaskOccurrence[]
}

/** The task a subtask belongs to, for its path and what the state of the parent means for it. */
export type TaskParent = {
  /** The occurrence and the task, by their ids. */
  id: string
  taskId: string
  title: string
  completed: boolean
  deletedAt: string | null
}

/**
 * One task occurrence for its details: every field is known, and each group of fields has a
 * delivery of its own, so the details tell which of them waits or was not accepted.
 */
export type TaskDetails = Required<Omit<TaskOccurrence, 'worked'>> &
  Pick<TaskOccurrence, 'worked'> & {
    /** The note of the task, one for all its occurrences, see `task-note.ts`; null without one. */
    note: string | null
    /** The pomodoro settings of its own; null without them, see `effectivePlan`. */
    pomodoroPlan: PomodoroPlan | null
    /** The ones of the task a subtask belongs to; null for any other. */
    parentPlan: PomodoroPlan | null
    deliveries: Record<EditedField | 'completed' | 'labels', TaskDelivery>
    /**
     * The revisions of the fields the user changes for a while. The client keeps the one from when
     * the change began and gives it to the command (ADR-0012), see `TaskSpace.renameTask`.
     */
    revisions: {
      title: number
      schedule: number
      recurrence: number
      note: number
      pomodoroPlan: number
    }
  }
