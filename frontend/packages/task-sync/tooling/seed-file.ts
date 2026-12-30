import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PowerSyncDatabase } from '@powersync/node'
import {
  guestTaskSchema,
  openAccountTasks,
  openGuestTasks,
  taskSchema,
  type TaskSpace,
} from '../index.ts'

/** The local day of this machine, or the one some days after it, `YYYY-MM-DD`. */
export function dayIn(days = 0) {
  const day = new Date()
  day.setDate(day.getDate() + days)
  return day.toLocaleDateString('sv')
}

/**
 * The clock, which never gives one moment twice: tasks, projects and labels go by when they were created. `goTo`
 * moves it, for what has taken its time.
 */
function createClock() {
  let last = 0
  let moved = 0
  return {
    now: () => new Date((last = Math.max(Date.now() + moved, last + 1))),
    goTo(moment: Date) {
      moved = moment.getTime() - Date.now()
      last = 0
    },
  }
}

type Fill = (tasks: TaskSpace, clock: Pick<ReturnType<typeof createClock>, 'goTo'>) => Promise<void>

/**
 * Writes `tasks.sqlite` into the directory of the first argument, with the tasks `fill` adds, for a check that
 * begins with them. They are made by the commands of the space, as the app makes them, so the file has nothing
 * the app could not have written itself.
 */
async function writeFile(
  schema: typeof guestTaskSchema | typeof taskSchema,
  open: (database: PowerSyncDatabase, now: () => Date) => TaskSpace,
  fill: Fill,
) {
  const dir = process.argv[2]
  if (!dir) throw new Error('Name the directory of the file.')
  const database = new PowerSyncDatabase({
    schema,
    database: {
      dbFilename: 'tasks.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
  })
  const clock = createClock()
  const tasks = open(database, clock.now)
  try {
    await fill(tasks, clock)
  } finally {
    await tasks.close()
  }
  // Everything in the one file, which is easier to carry.
  const file = new DatabaseSync(join(dir, 'tasks.sqlite'))
  file.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  file.close()
}

/** The file of a guest with the tasks `fill` adds. */
export const writeGuestFile = (fill: Fill) =>
  writeFile(
    guestTaskSchema,
    (database, now) => openGuestTasks({ database, newId: randomUUID, now }),
    fill,
  )

/** The file of the account `owner` with the tasks `fill` adds, which wait to be sent as those of a phone offline. */
export const writeAccountFile = (owner: string, fill: Fill) =>
  writeFile(
    taskSchema,
    (database, now) =>
      openAccountTasks({
        ...{ database, owner, newId: randomUUID, now },
        endpoint: 'https://steady.test/sync',
        issueSyncToken: async () => null,
        authorized: async () => null,
        applyTaskChanges: async () => null,
      }),
    fill,
  )
