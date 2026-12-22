import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { PowerSyncDatabase } from '@powersync/node'
import type { Schema } from '@powersync/common'
import {
  guestTaskSchema,
  openAccountTasks,
  openGuestTasks,
  taskSchema,
  type TaskList,
  type TaskListCounts,
  type TaskListItem,
  type TaskSpace,
  type TaskSyncPorts,
} from '@steady/task-sync'

import { openPowerSyncWorker } from '../api/powersync-worker'

type SessionPorts = Pick<TaskSyncPorts, 'issueSyncToken' | 'authorized' | 'applyTaskChanges'>

/** Whose tasks a command works with: the guest's or an account's, by its id. */
export type TaskOwner = 'guest' | (string & {})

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

  /** Opens a watch of the open space; a failure to read sends null. */
  function watch<T>(
    id: string,
    send: (value: T | null) => void,
    start: (listener: (value: T) => void, onError: (error: Error) => void) => () => void,
  ) {
    if (watches.has(id)) throw new Error('Подписка на задачи уже открыта.')
    const stop = start(send, (error) => {
      console.error('Steady tasks', error)
      send(null)
    })
    watches.set(id, stop)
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
    /** Watches the items of `list` for `today` under the renderer's watch `id`. */
    watchList(
      owner: TaskOwner,
      list: TaskList,
      today: string,
      id: string,
      send: (items: TaskListItem[] | null) => void,
    ) {
      watch(id, send, (listener, onError) => open(owner).watchList(list, today, listener, onError))
    },
    /** Watches the open tasks of each list for `today` under the renderer's watch `id`. */
    watchCounts(
      owner: TaskOwner,
      today: string,
      id: string,
      send: (counts: TaskListCounts | null) => void,
    ) {
      watch(id, send, (listener, onError) => open(owner).watchCounts(today, listener, onError))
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
    unsentChanges(owner: TaskOwner) {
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
