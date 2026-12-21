import type { CommonPowerSyncDatabase } from '@powersync/common'

import {
  changesShown,
  insertRow,
  openTaskSpace,
  updateRow,
  type ChangeWriter,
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
}

/** The guest writes rows as they are: nothing is recorded for Focus. */
const guestWriter: ChangeWriter = {
  insert: insertRow,
  async change(tx, change) {
    const { table, rowId, values } = change
    const row = await tx.getOptional<Values>(`SELECT * FROM ${table} WHERE id = ?`, [rowId])
    if (!row) throw new Error('Задача не найдена.')
    if (changesShown(change, row)) await updateRow(tx, table, rowId, values)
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
