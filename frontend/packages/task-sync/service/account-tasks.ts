import type { CommonPowerSyncDatabase } from '@powersync/common'

import type { TaskSyncPorts } from '../api/task-sync-ports.ts'
import type { TaskOccurrence } from '../model/task-schema.ts'
import {
  dayQuery,
  toOccurrence,
  unacceptedState,
  type DayRow,
  type Unaccepted,
} from './delivery.ts'
import { recordFieldChange } from './field-changes.ts'
import { syncCredentials } from './sync-credentials.ts'
import { uploadTaskChanges } from './upload-task-changes.ts'

/** Pause before the next attempt after `failures` failed ones in a row: 1 s, doubling to 1 min. */
const retryDelay = (failures: number) => Math.min(1000 * 2 ** (failures - 1), 60_000)
/**
 * Pause while the session is closed. Finding that out takes no request, and a sign-in to the
 * same account may not restart the sync connection, so the next look comes soon.
 */
const signInDelay = 5000

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve()
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}

const calendarDay = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export type AccountTasks = {
  /** Creates a one-off task with its occurrence on `day` (`YYYY-MM-DD`) in one local transaction. */
  createTask(input: { title: string; day: string }): Promise<TaskOccurrence>
  /**
   * Marks or unmarks an occurrence at once; the change goes to Focus with the revision of
   * the completion it was made on. Setting the current value records nothing.
   */
  setCompleted(occurrence: string, completed: boolean): Promise<void>
  /** Calls `listener` with the day's tasks now and after every local or synced change. */
  watchDay(
    day: string,
    listener: (tasks: TaskOccurrence[]) => void,
    onError?: (error: Error) => void,
  ): () => void
  /** Changes of this account that Focus has not accepted yet. */
  unsentChanges(): Promise<number>
  close(): Promise<void>
}

export function openAccountTasks(ports: TaskSyncPorts): AccountTasks {
  const { database, owner, newId } = ports
  const watches = new Set<AbortController>()
  const listings = new Set<() => void>()
  // Aborts once the space closes: its commands, watches and Focus answers end with it.
  const closing = new AbortController()
  let closed = false
  function assertOpen() {
    if (closed) throw new Error('Пространство задач закрыто.')
  }
  // Whether the last upload attempt found no session; listed pending changes then need a sign-in.
  let signInRequired = false
  function setSignInRequired(value: boolean) {
    if (signInRequired === value) return
    signInRequired = value
    for (const relist of listings) relist()
  }
  // A restored connection or closing ends the pause before the next attempt.
  let pause: AbortController | null = null
  let connected = false
  const stopListening = database.registerListener({
    statusChanged(status) {
      if (status.connected && !connected) pause?.abort()
      connected = status.connected
    },
  })

  /**
   * Sends the queue in order. A failed attempt keeps the transaction queued and is repeated
   * after a growing pause; Focus's final answers complete it inside `uploadTaskChanges`.
   */
  async function uploadData(db: CommonPowerSyncDatabase) {
    for (let failures = 0; ;) {
      assertOpen()
      let result: 'sent' | 'signInRequired' | 'closed' | 'failed'
      try {
        result = await uploadTaskChanges(db, ports, closing.signal)
      } catch (error) {
        if (closed) throw error
        console.warn('Steady task upload', error)
        result = 'failed'
      }
      // The transaction stays queued for the next opening of this account's file.
      if (result === 'closed') assertOpen()
      // Any answer from the session shows whether a sign-in is needed; a failure tells nothing.
      if (result !== 'failed') setSignInRequired(result === 'signInRequired')
      if (result === 'sent') return
      if (result === 'failed') failures += 1
      pause = new AbortController()
      const delay = result === 'failed' ? retryDelay(failures) : signInDelay
      await (ports.sleep ?? sleep)(delay, pause.signal)
      pause = null
    }
  }

  const credentials = syncCredentials(ports)
  database
    .connect({
      // A token that arrives after closing is not handed to the sync connection.
      fetchCredentials: async () => {
        const issued = closed ? null : await credentials()
        return closed ? null : issued
      },
      uploadData,
    })
    .catch((error: unknown) => console.error('Steady task sync', error))

  return {
    async createTask({ title, day }) {
      assertOpen()
      const name = title.trim()
      if (name.length < 1 || name.length > 500)
        throw new Error('Название задачи должно содержать от 1 до 500 символов.')
      if (!calendarDay.test(day)) throw new Error('Дата задачи должна быть в формате ГГГГ-ММ-ДД.')
      const task: TaskOccurrence = {
        id: newId(),
        taskId: newId(),
        title: name,
        completed: false,
        delivery: { state: 'pending' },
      }
      const metadata = () => JSON.stringify({ operation: newId() })
      await database.writeTransaction(async (tx) => {
        await tx.execute('INSERT INTO tasks (id, owner_id, title, _metadata) VALUES (?, ?, ?, ?)', [
          task.taskId,
          owner,
          name,
          metadata(),
        ])
        await tx.execute(
          `INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on, completed, _metadata)
           VALUES (?, ?, ?, ?, 0, ?)`,
          [task.id, task.taskId, owner, day, metadata()],
        )
      })
      return task
    },
    async setCompleted(occurrence, completed) {
      assertOpen()
      await database.writeTransaction(async (tx) => {
        const unaccepted = await tx.getOptional<Unaccepted>(
          `SELECT completed AS kept, reason, confirmed, confirmed_revision
           FROM unaccepted_changes WHERE id = ?`,
          [occurrence],
        )
        const row = await tx.getOptional<{ completed: number; completed_revision: number | null }>(
          'SELECT completed, completed_revision FROM task_occurrences WHERE id = ?',
          [occurrence],
        )
        // Choosing between a refused or conflicting change and Focus's value is a later stage.
        if (unaccepted && (!row || unacceptedState(unaccepted, row)))
          throw new Error('Сервер не принял изменение этой задачи.')
        if (!row) throw new Error('Задача не найдена.')
        if ((row.completed === 1) === completed) return
        // A conflict that no longer matters gave this device the revision Focus holds.
        if (unaccepted)
          await tx.execute('DELETE FROM unaccepted_changes WHERE id = ?', [occurrence])
        const metadata = await recordFieldChange(tx, {
          operation: newId(),
          rowId: occurrence,
          field: 'completed',
          // Focus creates an occurrence at revision 1; a local one has none until it syncs.
          confirmedRevision: Math.max(
            row.completed_revision ?? 1,
            unaccepted?.confirmed_revision ?? 0,
          ),
        })
        await tx.execute('UPDATE task_occurrences SET completed = ?, _metadata = ? WHERE id = ?', [
          completed ? 1 : 0,
          JSON.stringify(metadata),
          occurrence,
        ])
      })
    },
    watchDay(day, listener, onError) {
      assertOpen()
      const watch = new AbortController()
      watches.add(watch)
      let rows: DayRow[] | null = null
      const list = () => {
        if (rows && !watch.signal.aborted)
          listener(rows.map((row) => toOccurrence(row, signInRequired)))
      }
      listings.add(list)
      watch.signal.addEventListener('abort', () => listings.delete(list))
      database.watch(
        dayQuery,
        [day, day],
        {
          onResult: (result) => {
            if (watch.signal.aborted) return
            rows = (result.rows?._array ?? []) as DayRow[]
            list()
          },
          onError: (error) => {
            if (!watch.signal.aborted) onError?.(error)
          },
        },
        { signal: watch.signal },
      )
      return () => {
        watch.abort()
        watches.delete(watch)
      }
    },
    async unsentChanges() {
      assertOpen()
      return (await database.getUploadQueueStats()).count
    },
    async close() {
      if (closed) return
      closed = true
      closing.abort()
      pause?.abort()
      stopListening()
      for (const watch of watches) watch.abort()
      watches.clear()
      // Closing keeps the file and its upload queue for the next sign-in.
      await database.close()
    },
  }
}
