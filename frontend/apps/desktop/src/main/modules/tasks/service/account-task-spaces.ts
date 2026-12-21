import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { PowerSyncDatabase } from '@powersync/node'
import {
  openAccountTasks,
  taskSchema,
  type TaskSpace,
  type TaskOccurrence,
  type TaskSyncPorts,
} from '@steady/task-sync'

import { openPowerSyncWorker } from '../api/powersync-worker'

type SessionPorts = Pick<TaskSyncPorts, 'issueSyncToken' | 'authorized' | 'applyTaskChanges'>

/** One open PowerSync space for the current account and the renderer watches on it. */
export function createAccountTaskSpaces({
  directory,
  endpoint,
  session,
}: {
  directory: string
  endpoint: string
  session: SessionPorts
}) {
  let current: { owner: string; tasks: TaskSpace } | null = null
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
    const tasks = openAccountTasks({ database, owner, endpoint, newId: randomUUID, ...session })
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
    createTask(owner: string, input: { title: string; day: string }) {
      return open(owner).createTask(input)
    },
    setCompleted(owner: string, occurrence: string, completed: boolean) {
      return open(owner).setCompleted(occurrence, completed)
    },
    setPlannedTime(owner: string, occurrence: string, minutes: number | null) {
      return open(owner).setPlannedTime(occurrence, minutes)
    },
    /** Changes of the account that Focus has not accepted yet, for the sign-out warning. */
    unsentChanges(owner: string) {
      return open(owner).unsentChanges()
    },
    /** Closes the open space unless it belongs to `owner`, as after signing in to another account. */
    async keepOnly(owner: string) {
      if (current && current.owner !== owner) await close()
    },
    unwatch(id: string) {
      watches.get(id)?.()
      watches.delete(id)
    },
    close,
  }
}
