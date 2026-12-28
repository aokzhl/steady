import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PowerSyncDatabase } from '@powersync/node'
import { guestTaskSchema, openGuestTasks, type TaskSpace } from '../index.ts'

/** The local day of this machine, or the one some days after it, `YYYY-MM-DD`. */
export function dayIn(days = 0) {
  const day = new Date()
  day.setDate(day.getDate() + days)
  return day.toLocaleDateString('sv')
}

/**
 * Writes `tasks.sqlite` of a guest into the directory of the first argument, with the tasks `fill` adds, for
 * a check that begins with them. They are made by the commands of the space, as the app makes them, so the
 * file has nothing the app could not have written itself.
 */
export async function writeGuestFile(fill: (tasks: TaskSpace) => Promise<void>) {
  const dir = process.argv[2]
  if (!dir) throw new Error('Name the directory of the file.')
  const database = new PowerSyncDatabase({
    schema: guestTaskSchema,
    database: {
      dbFilename: 'tasks.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
  })
  const tasks = openGuestTasks({ database, newId: randomUUID })
  try {
    await fill(tasks)
  } finally {
    await tasks.close()
  }
  // Everything in the one file, which is easier to carry.
  const file = new DatabaseSync(join(dir, 'tasks.sqlite'))
  file.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  file.close()
}
