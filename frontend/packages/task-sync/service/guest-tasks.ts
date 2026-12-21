import type { CommonPowerSyncDatabase } from '@powersync/common'

import { tableSpec, type StoredValue } from '../model/task-tables.ts'
import { openTaskSpace, type ChangeWriter, type TaskSpace } from './task-space.ts'

export type GuestTaskPorts = {
  /** The guest's own database file, opened with `guestTaskSchema` and never connected. */
  database: CommonPowerSyncDatabase
  /** A new random UUID for rows. */
  newId: () => string
  /** The current moment, for the moments of creation and completion; the clock by default. */
  now?: () => Date
}

type Values = Record<string, StoredValue>

/** The guest writes rows as they are: nothing is recorded for Focus. */
const guestWriter: ChangeWriter = {
  async insert(tx, table, values) {
    const columns = Object.keys(values)
    await tx.execute(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      columns.map((column) => values[column] ?? null),
    )
  },
  async change(tx, { table, rowId, group: name, values }) {
    const group = tableSpec(table).groups[name]!
    const row = await tx.getOptional<Values>(`SELECT * FROM ${table} WHERE id = ?`, [rowId])
    if (!row) throw new Error('Задача не найдена.')
    const compared = (group.compare ?? group.columns).filter((column) => column in values)
    if (compared.every((column) => (row[column] ?? null) === (values[column] ?? null))) return
    const columns = Object.keys(values)
    await tx.execute(
      `UPDATE ${table} SET ${columns.map((column) => column + ' = ?').join(', ')} WHERE id = ?`,
      [...columns.map((column) => values[column] ?? null), rowId],
    )
  },
}

type GuestRow = {
  id: string
  task_id: string
  title: string
  scheduled_on: string | null
  planned_time: number | null
  completed: number
  completed_at: string | null
}

const guestDayQuery = `SELECT o.id, o.task_id, t.title, o.scheduled_on, o.planned_time,
    o.completed, o.completed_at
  FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
  WHERE o.scheduled_on = ?
  ORDER BY t.title, o.id`

/**
 * The guest's task space: the same commands and watches as an account's, in a file of its own,
 * without a connection to PowerSync and without anything to send. It works with any PowerSync
 * database: Node on the Mac, React Native on the phone.
 */
export function openGuestTasks({ database, newId, now }: GuestTaskPorts): TaskSpace {
  const core = openTaskSpace<GuestRow>({
    database,
    owner: null,
    newId,
    now: now ?? (() => new Date()),
    writer: guestWriter,
    listing: {
      query: guestDayQuery,
      params: (day) => [day],
      toOccurrence: (row) => ({
        id: row.id,
        taskId: row.task_id,
        title: row.title,
        completed: row.completed === 1,
        delivery: { state: 'local' },
        scheduledOn: row.scheduled_on,
        plannedTime: row.planned_time,
        completedAt: row.completed_at,
      }),
      created: { state: 'local' },
    },
  })
  return {
    ...core.space,
    async unsentChanges() {
      core.assertOpen()
      return 0
    },
    async close() {
      if (core.closed) return
      core.end()
      await database.close()
    },
  }
}
