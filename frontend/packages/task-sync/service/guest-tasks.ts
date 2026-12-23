import type { CommonPowerSyncDatabase } from '@powersync/common'

import type { HasActiveSession } from '../model/project.ts'
import { readProjectColor } from '../model/project-values.ts'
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
  type ItemFields,
  type ListedProject,
  type Projects,
  type TaskSpace,
  type Values,
} from './task-space.ts'

export type GuestTaskPorts = {
  /** The guest's own database file, opened with `guestTaskSchema` and never connected. */
  database: CommonPowerSyncDatabase
  /** A new random UUID for rows. */
  newId: () => string
  /** The current moment, for the moments of creation and completion; the clock by default. */
  now?: () => Date
  /** See `HasActiveSession`. */
  hasActiveSession?: HasActiveSession
}

/** The guest writes rows as they are: nothing is recorded for Focus. */
const guestWriter: ChangeWriter = {
  insert: insertRow,
  async change(tx, change) {
    const { table, rowId, values } = change
    const row = await tx.getOptional<Values>(`SELECT * FROM ${table} WHERE id = ?`, [rowId])
    if (!row) throw new Error(notFound(table))
    const group = tableSpec(table).groups[change.group]!
    if (changesGroup(group, row, values)) await updateRow(tx, table, rowId, values)
  },
  async remove(tx, table, rowId) {
    await tx.execute(`DELETE FROM ${table} WHERE id = ?`, [rowId])
  },
}

type GuestRow = {
  id: string
  task_id: string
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
}

const guestQuery = (where: string, order: string, fields?: ItemFields) => `SELECT * FROM (
    SELECT o.id, o.task_id, t.title, t.priority, t.project_id, t.created_at, t.deleted_at,${fields?.note ? ' t.note,' : ''}
      o.scheduled_on, o.planned_time, o.completed, o.completed_at
    FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
  ) i
  WHERE ${where}
  ORDER BY ${order}`

/** A guest task stays on this device, and so does every field of it. */
const local: TaskDelivery = { state: 'local' }

const toItem = (row: GuestRow, projects: Projects) => ({
  id: row.id,
  taskId: row.task_id,
  title: row.title,
  priority: readPriority(row.priority),
  project: projects.get(row.project_id ?? '')?.project ?? null,
  completed: row.completed === 1,
  delivery: local,
  scheduledOn: row.scheduled_on,
  plannedTime: row.planned_time,
  completedAt: row.completed_at,
  deletedAt: row.deleted_at,
})

type ProjectRow = {
  id: string
  name: string | null
  color: string | null
  archived: number | null
  created_at: string | null
}

const toProject = (row: ProjectRow): ListedProject => ({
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

/**
 * The guest's task space: the same commands and watches as an account's, in a file of its own,
 * without a connection to PowerSync and without anything to send. It works with any PowerSync
 * database: Node on the Mac, React Native on the phone.
 */
export function openGuestTasks({
  database,
  newId,
  now,
  hasActiveSession,
}: GuestTaskPorts): TaskSpace {
  const core = openTaskSpace<GuestRow, ProjectRow>({
    database,
    owner: null,
    newId,
    now: now ?? (() => new Date()),
    writer: guestWriter,
    hasActiveSession,
    listing: {
      query: guestQuery,
      // The guest keeps no changes apart from its rows.
      mayDiffer: '0',
      toOccurrence: toItem,
      projects: 'SELECT id, name, color, archived, created_at FROM projects',
      toProject,
      toDetails: (row, projects) => ({
        ...toItem(row, projects),
        note: row.note ?? null,
        deliveries: {
          title: local,
          priority: local,
          note: local,
          project: local,
          schedule: local,
          deleted: local,
          completed: local,
        },
        // Nobody else changes the tasks of the guest.
        revisions: { title: 1, schedule: 1, note: 1 },
      }),
      anyTask: `SELECT EXISTS (SELECT 1 FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
        WHERE t.deleted_at IS NULL) AS present`,
      created: local,
    },
  })
  return {
    ...core.space,
    async discardRefused() {
      core.assertOpen()
      throw new Error(notRefused)
    },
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
