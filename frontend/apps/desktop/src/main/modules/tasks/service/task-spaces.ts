import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { PowerSyncDatabase } from '@powersync/node'
import type { Schema } from '@powersync/common'
import {
  guestTaskSchema,
  openAccountTasks,
  openGuestTasks,
  taskSchema,
  type TaskSpace,
  type TaskOccurrence,
  type TaskSyncPorts,
} from '@steady/task-sync'

import { openPowerSyncWorker } from '../api/powersync-worker'

type SessionPorts = Pick<TaskSyncPorts, 'issueSyncToken' | 'authorized' | 'applyTaskChanges'>

/** Whose tasks a command works with: the guest's or an account's, by its id. */
export type TaskOwner = 'guest' | (string & {})

/**
 * Removes the file of the demo task that versions before real guest tasks kept in the profile.
 * Its value is not carried over: the guest starts with an empty Today.
 */
export function removeDemoTask(profile: string) {
  for (const suffix of ['', '-journal', '-wal', '-shm'])
    rmSync(join(profile, 'demo-task.sqlite' + suffix), { force: true })
}

/**
 * One open task space for the current context and the renderer watches on it: the guest's file
 * `guest/tasks.sqlite`, never connected, or an account's `accounts/<id>/tasks.sqlite`, synced
 * through PowerSync. Opening another one closes the previous space with all its watches.
 */
export function createTaskSpaces({
  profile,
  endpoint,
  session,
}: {
  /** The profile folder that holds the task files. */
  profile: string
  endpoint: string
  session: SessionPorts
}) {
  let current: { owner: TaskOwner; tasks: TaskSpace } | null = null
  const watches = new Map<string, () => void>()

  function database(location: string, schema: Schema) {
    mkdirSync(location, { recursive: true, mode: 0o700 })
    return new PowerSyncDatabase({
      schema,
      database: {
        dbFilename: 'tasks.sqlite',
        dbLocation: location,
        implementation: { type: 'node:sqlite' },
        openWorker: openPowerSyncWorker,
      },
    })
  }

  function open(owner: TaskOwner) {
    if (current?.owner === owner) return current.tasks
    void close().catch((error: unknown) => console.error('Steady task space close', error))
    const tasks =
      owner === 'guest'
        ? openGuestTasks({
            database: database(join(profile, 'guest'), guestTaskSchema),
            newId: randomUUID,
          })
        : openAccountTasks({
            database: database(join(profile, 'accounts', owner), taskSchema),
            owner,
            endpoint,
            newId: randomUUID,
            ...session,
          })
    current = { owner, tasks }
    return tasks
  }

  async function close() {
    for (const stop of watches.values()) stop()
    watches.clear()
    const closing = current
    current = null
    // An account's file and its upload queue stay on disk for the next sign-in.
    await closing?.tasks.close()
  }

  return {
    watchDay(
      owner: TaskOwner,
      day: string,
      id: string,
      send: (tasks: TaskOccurrence[] | null) => void,
    ) {
      if (watches.has(id)) throw new Error('Подписка на задачи уже открыта.')
      const stop = open(owner).watchDay(day, send, (error) => {
        console.error('Steady tasks', error)
        send(null)
      })
      watches.set(id, stop)
    },
    createTask(owner: TaskOwner, input: { title: string; day: string | null }) {
      return open(owner).createTask(input)
    },
    setCompleted(owner: TaskOwner, occurrence: string, completed: boolean) {
      return open(owner).setCompleted(occurrence, completed)
    },
    setPlannedTime(owner: TaskOwner, occurrence: string, minutes: number | null) {
      return open(owner).setPlannedTime(occurrence, minutes)
    },
    /** Changes of the account that Focus has not accepted yet, for the sign-out warning. */
    unsentChanges(owner: string) {
      return open(owner).unsentChanges()
    },
    /** Closes the open space unless it belongs to `owner`, as after signing in. */
    async keepOnly(owner: TaskOwner) {
      if (current && current.owner !== owner) await close()
    },
    unwatch(id: string) {
      watches.get(id)?.()
      watches.delete(id)
    },
    close,
  }
}
