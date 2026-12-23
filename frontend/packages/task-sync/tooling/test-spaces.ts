import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach } from 'vitest'

import {
  guestTaskSchema,
  openAccountTasks,
  openGuestTasks,
  taskSchema,
  type GuestTaskPorts,
  type TaskSpace,
} from '../index.ts'

export const accountA = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
export const accountB = '0b5e7a52-6d0f-4f3c-8f0e-1b7f6f7f3c11'

/**
 * The task spaces of one device for the tests of a file: the guest's and each account's, every
 * one in a file of its own as on a device. An account has no device session, as offline, so its
 * changes stay queued.
 */
export function testSpaces() {
  let dir: string
  let last = 0
  // The order of tasks, projects and labels is by the moment: a fast test makes two in one millisecond.
  const now = () => new Date((last = Math.max(Date.now(), last + 1)))
  const opened: TaskSpace[] = []
  const databases = new WeakMap<TaskSpace, PowerSyncDatabase>()

  async function closeAll() {
    await Promise.all(opened.splice(0).map((tasks) => tasks.close()))
  }
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'steady-task-spaces-'))
  })
  afterEach(async () => {
    await closeAll()
    await rm(dir, { recursive: true, force: true })
  })

  return {
    closeAll,
    databaseOf: (tasks: TaskSpace) => databases.get(tasks)!,
    /** Opens the space of `guest` or of an account. */
    open(
      owner: string,
      ports: Pick<GuestTaskPorts, 'now' | 'monotonic' | 'hasActiveSession'> = {},
    ) {
      const database = new PowerSyncDatabase({
        schema: owner === 'guest' ? guestTaskSchema : taskSchema,
        database: {
          dbFilename: owner + '.sqlite',
          dbLocation: dir,
          implementation: { type: 'node:sqlite' },
        },
      })
      const tasks =
        owner === 'guest'
          ? openGuestTasks({ database, newId: randomUUID, now, ...ports })
          : openAccountTasks({
              database,
              owner,
              endpoint: 'https://steady.test/sync',
              issueSyncToken: async () => null,
              authorized: async () => null,
              applyTaskChanges: async () => null,
              newId: randomUUID,
              now,
              ...ports,
            })
      opened.push(tasks)
      databases.set(tasks, database)
      return tasks
    },
  }
}
