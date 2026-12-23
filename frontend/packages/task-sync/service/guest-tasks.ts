import type { CommonPowerSyncDatabase } from '@powersync/common'

import type { TaskSyncPorts } from '../api/task-sync-ports.ts'
import { readPlan } from '../model/pomodoro.ts'
import { readProjectColor } from '../model/project-values.ts'
import { placeOf, type SeriesPlace } from '../model/series.ts'
import { readPriority } from '../model/task-priority.ts'
import type { TaskDelivery } from '../model/task-schema.ts'
import { changesGroup, tableSpec } from '../model/task-tables.ts'
import {
  insertRow,
  notFound,
  notRefused,
  openTaskSpace,
  updateRow,
  type ChangeWriter,
  type Catalog,
  type ItemFields,
  type ListedLabel,
  type ListedProject,
  type TaskSpace,
  type Values,
} from './task-space.ts'
import { hasResult } from './delivery.ts'
import { settleGuestImport, type AccountFile } from './guest-import.ts'
import { readResult } from '../model/time-results.ts'
import { guestResults } from './time-results.ts'

export type GuestTaskPorts = Pick<TaskSyncPorts, 'overRestart' | 'after'> & {
  /** The guest's own database file, opened with `guestTaskSchema` and never connected. */
  database: CommonPowerSyncDatabase
  /** A new random UUID for rows. */
  newId: () => string
  /** The current moment, for the moments of creation and completion; the clock by default. */
  now?: () => Date
  /** See `TaskSyncPorts.monotonic`. */
  monotonic?: () => number
  /** The name of the time zone of the device; by default the one of the platform. */
  timeZone?: () => string | null
  /**
   * Opens the file of an account a move of the guest did not end in, null if there is none. The space opens only
   * once that is settled, see `finishGuestImport`: a file that cannot be read fails it, as its own would.
   */
  accountFile?: (account: string) => Promise<AccountFile | null>
}

/** The guest writes rows as they are: nothing is recorded for Focus. */
const guestWriter: ChangeWriter = {
  insert: insertRow,
  async change(tx, change) {
    const { table, rowId, values } = change
    const row = await tx.getOptional<Values>(`SELECT * FROM ${table} WHERE id = ?`, [rowId])
    const { computed } = change
    if (!row && !computed) throw new Error(notFound(table))
    const group = tableSpec(table).groups[change.group]!
    if (!changesGroup(group, row ?? computed!, values)) return null
    if (row) await updateRow(tx, table, rowId, values)
    else await insertRow(tx, table, { id: rowId, ...computed, ...values })
    return null
  },
  async remove(tx, table, rowId) {
    await tx.execute(`DELETE FROM ${table} WHERE id = ?`, [rowId])
  },
}

type GuestRow = {
  id: string
  of_series: number
  period: string | null
  source_on: string | null
  recurrence: string | null
  pomodoro_plan: string | null
  task_id: string
  parent_occurrence_id: string | null
  parent_id?: string | null
  title: string
  priority: string | null
  /** Only in the details. */
  note?: string | null
  project_id: string | null
  created_at: string | null
  deleted_at: string | null
  scheduled_on: string | null
  planned_time: number | null
  completed: number
  completed_at: string | null
  skipped: number | null
  /** Not of the subtasks apart from their occurrences. */
  worked?: number
}

const guestQuery = (
  where: string,
  order: string,
  fields?: ItemFields,
) => `SELECT i.*, ${hasResult} AS worked FROM (
    SELECT o.id, 0 AS of_series, o.period, o.source_on, t.recurrence, t.pomodoro_plan, o.task_id, o.parent_occurrence_id, t.title, t.priority, t.project_id, t.created_at, t.deleted_at,${fields?.note ? ' t.note,' : ''}
      o.scheduled_on, o.planned_time, o.completed, o.completed_at, o.skipped
    FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
    UNION ALL
    SELECT t.id, 1, NULL, NULL, t.recurrence, t.pomodoro_plan, t.id, NULL, t.title, t.priority, t.project_id, t.created_at, t.deleted_at,${fields?.note ? ' t.note,' : ''}
      NULL, NULL, 0, NULL, NULL
    FROM tasks t WHERE t.recurrence > ''
  ) i
  WHERE ${where}
  ORDER BY ${order}`

const guestSubtasks = (fields?: ItemFields) => `SELECT t.id, 1 AS of_series, NULL AS period,
      NULL AS source_on, NULL AS recurrence, t.pomodoro_plan, t.id AS task_id, NULL AS parent_occurrence_id, t.parent_id, t.title, t.priority,
      t.project_id, t.created_at, t.deleted_at,${fields?.note ? ' t.note,' : ''}
      NULL AS scheduled_on, NULL AS planned_time, 0 AS completed, NULL AS completed_at, NULL AS skipped
    FROM tasks t WHERE t.parent_id IN (SELECT value FROM json_each(?))
    ORDER BY t.created_at, t.id`

/** A guest task stays on this device, and so does every field of it. */
const local: TaskDelivery = { state: 'local' }

const toItem = (row: GuestRow, catalog: Catalog) =>
  placeOf(row.recurrence, { period: row.period, on: row.source_on }, { ...itemOf(row, catalog) })

const itemOf = (row: GuestRow, catalog: Catalog) => ({
  id: row.id,
  taskId: row.task_id,
  title: row.title,
  priority: readPriority(row.priority),
  project: catalog.projects.get(row.project_id ?? '')?.project ?? null,
  labels: catalog.labelsOf(row.task_id),
  completed: row.completed === 1,
  skipped: row.skipped === 1,
  ...(row.worked === 1 ? { worked: true } : {}),
  delivery: local,
  scheduledOn: row.scheduled_on,
  plannedTime: row.planned_time,
  series: null as SeriesPlace | null,
  ended: null as SeriesPlace | null,
  completedAt: row.completed_at,
  deletedAt: row.deleted_at,
  parent: null,
  children: [],
})

/** A project or a label. */
type EntityRow = {
  id: string
  name: string | null
  color: string | null
  /** Of a project. */
  archived?: number | null
  created_at: string | null
  /** Of a label. */
  deleted_at?: string | null
  /** Of the profile. */
  display_name?: string | null
}

const toProject = (row: EntityRow): ListedProject => ({
  project: {
    id: row.id,
    name: row.name ?? '',
    color: readProjectColor(row.color),
    archived: row.archived === 1,
    createdAt: row.created_at,
  },
  delivery: { state: 'local' },
  // Nobody else changes the projects of the guest.
  revisions: { name: 1 },
})

const toLabel = (row: EntityRow): ListedLabel => ({
  label: {
    id: row.id,
    name: row.name ?? '',
    color: readProjectColor(row.color),
    createdAt: row.created_at,
  },
  deleted: (row.deleted_at ?? null) !== null,
  delivery: { state: 'local' },
  revisions: { name: 1 },
})

/**
 * The guest's task space: the same commands and watches as an account's, in a file of its own,
 * without a connection to PowerSync and without anything to send. It works with any PowerSync
 * database: Node on the Mac, React Native on the phone.
 */
export function openGuestTasks({
  database,
  newId,
  now,
  monotonic,
  overRestart,
  after,
  timeZone,
  accountFile,
}: GuestTaskPorts): TaskSpace {
  const settled = settleGuestImport(database, accountFile)
  // The commands and the watches of the space report it.
  settled.catch(() => {})
  const core = openTaskSpace<GuestRow, EntityRow>({
    database,
    owner: null,
    newId,
    now: now ?? (() => new Date()),
    monotonic,
    overRestart,
    after,
    timeZone,
    ready: settled,
    writer: guestWriter,
    listing: {
      query: guestQuery,
      subtasks: guestSubtasks,
      // The guest keeps no changes apart from its rows.
      mayDiffer: '0',
      differing: '',
      hasOpenChildren: `EXISTS (SELECT 1 FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
        WHERE o.parent_occurrence_id = i.id AND o.completed = 0 AND t.deleted_at IS NULL)`,
      toOccurrence: toItem,
      catalog: {
        projects: 'SELECT id, name, color, archived, created_at FROM projects',
        labels: 'SELECT id, name, color, created_at, deleted_at FROM labels',
        links: 'SELECT task_id, label_id FROM task_labels',
      },
      toProject,
      toLabel,
      toDetails: (row, catalog) => ({
        ...toItem(row, catalog),
        note: row.note ?? null,
        pomodoroPlan: readPlan(row.pomodoro_plan),
        parentPlan: null,
        deliveries: {
          title: local,
          priority: local,
          note: local,
          project: local,
          recurrence: local,
          pomodoro_plan: local,
          labels: local,
          schedule: local,
          deleted: local,
          completed: local,
        },
        // Nobody else changes the tasks of the guest.
        revisions: { title: 1, schedule: 1, recurrence: 1, note: 1, pomodoroPlan: 1 },
      }),
      anyTask: `SELECT EXISTS (SELECT 1 FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
        WHERE o.parent_occurrence_id IS NULL AND t.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM tasks WHERE recurrence > '' AND deleted_at IS NULL) AS present`,
      created: local,
      profile: 'SELECT id, display_name FROM profiles',
      toProfile: (row) => ({
        name: row.display_name ?? null,
        delivery: { state: 'local' },
        // Nobody else changes the name of the guest.
        revision: 1,
      }),
      results: guestResults,
      toResult: (row) => readResult(row),
      reported:
        'SELECT id, title, parent_id, project_id FROM tasks WHERE id IN (SELECT value FROM json_each(?))',
      resultsQueue: null,
      toResultsQueue: (counts) => ({ ...counts, signInRequired: false }),
    },
  })
  return {
    ...core.space,
    async discardRefused() {
      core.assertOpen()
      throw new Error(notRefused)
    },
    // The guest sends nothing.
    sendNow() {},
    async unsentChanges() {
      core.assertOpen()
      return 0
    },
    async close() {
      if (core.closed) return
      core.end()
      await core.closeFile()
    },
  }
}
