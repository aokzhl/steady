import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { PowerSyncDatabase } from '@powersync/node'
import {
  openAccountTasks,
  taskSchema,
  type AccountTasks,
  type SyncToken,
  type TaskOccurrence,
} from '@steady/task-sync'

import { openPowerSyncWorker } from '../api/powersync-worker'

/** One open PowerSync space for the current account and the renderer watches on it. */
export function createAccountTaskSpaces({
  directory,
  endpoint,
  issueSyncToken,
}: {
  directory: string
  endpoint: string
  issueSyncToken: () => Promise<SyncToken | null>
}) {
  let current: { owner: string; tasks: AccountTasks } | null = null
  const watches = new Map<string, () => void>()

  function open(owner: string) {
    if (current?.owner === owner) return current.tasks
    void close().catch((error: unknown) => console.error('Steady task space close', error))
    const location = join(directory, owner)
    mkdirSync(location, { recursive: true, mode: 0o700 })
    const database = new PowerSyncDatabase({
      schema: taskSchema,
      database: {
        dbFilename: 'tasks.sqlite',
        dbLocation: location,
        implementation: { type: 'node:sqlite' },
        openWorker: openPowerSyncWorker,
      },
    })
    const tasks = openAccountTasks({ database, owner, endpoint, issueSyncToken })
    current = { owner, tasks }
    return tasks
  }

  async function close() {
    for (const stop of watches.values()) stop()
    watches.clear()
    const closing = current
    current = null
    // The file and its upload queue stay on disk for the next sign-in of the same account.
    await closing?.tasks.close()
  }

  return {
    /** Opening another account's space closes the previous one with all its watches. */
    watchDay(
      owner: string,
      day: string,
      id: string,
      send: (tasks: TaskOccurrence[] | null) => void,
    ) {
      if (watches.has(id)) throw new Error('Подписка на задачи уже открыта.')
      const stop = open(owner).watchDay(day, send, (error) => {
        console.error('Steady account tasks', error)
        send(null)
      })
      watches.set(id, stop)
    },
    unwatch(id: string) {
      watches.get(id)?.()
      watches.delete(id)
    },
    close,
  }
}
