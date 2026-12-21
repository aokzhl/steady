import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import type { TaskSyncPorts } from '../api/task-sync-ports.ts'
import type { TaskOccurrence } from '../model/task-schema.ts'
import { tableSpec, type StoredValue, type SyncedTableName } from '../model/task-tables.ts'
import { dayQuery, toOccurrence, type DayRow } from './delivery.ts'
import { recordGroupChange, type ChangeMetadata } from './field-changes.ts'
import { syncCredentials } from './sync-credentials.ts'
import { stillUnaccepted, upgradeUnaccepted, type Unaccepted } from './unaccepted-changes.ts'
import { uploadTaskChanges } from './upload-task-changes.ts'

type Values = Record<string, StoredValue>

/**
 * Changes one group of a synced row in the writing transaction: the local row at once, and an
 * operation for Focus with the revision the change was made on. A change of a group that keeps
 * a change Focus did not accept joins its local side when `joinUnaccepted`, and is refused
 * otherwise. Setting the values the row already shows records nothing.
 */
async function changeGroup(
  tx: Transaction,
  change: {
    operation: string
    table: SyncedTableName
    rowId: string
    group: string
    values: Values
    joinUnaccepted: boolean
  },
) {
  const { table, rowId, group: name, values } = change
  const group = tableSpec(table).groups[name]!
  const refused = await tx.getOptional<{ id: string }>(
    'SELECT id FROM unaccepted_changes WHERE row_table = ? AND row_id = ? AND field_group IS NULL',
    [table, rowId],
  )
  // Choosing between a refused or conflicting change and Focus's value is a later stage.
  if (refused) throw new Error('Сервер не принял изменение этой задачи.')
  const row = await tx.getOptional<Values>(`SELECT * FROM ${table} WHERE id = ?`, [rowId])
  if (!row) throw new Error('Задача не найдена.')
  const kept = await tx.getOptional<Unaccepted>(
    'SELECT * FROM unaccepted_changes WHERE row_table = ? AND row_id = ? AND field_group = ?',
    [table, rowId, name],
  )
  const local = kept ? stillUnaccepted(kept, row) : null
  if (local && !change.joinUnaccepted) throw new Error('Сервер не принял изменение этой задачи.')
  const shown = { ...row, ...local }
  const compared = (group.compare ?? group.columns).filter((column) => column in values)
  if (compared.every((column) => (shown[column] ?? null) === (values[column] ?? null))) return
  // A conflict that no longer matters gave this device the revision Focus holds.
  if (kept && !local) await tx.execute('DELETE FROM unaccepted_changes WHERE id = ?', [kept.id])
  const metadata: ChangeMetadata = { operation: change.operation }
  await recordGroupChange(tx, metadata, {
    rowId,
    group: name,
    // Focus creates a row at revision 1; a local one has none until it syncs.
    confirmedRevision: Math.max(Number(row[group.revision] ?? 1), kept?.confirmed_revision ?? 0),
    onUnaccepted: local !== null,
  })
  const columns = Object.keys(values)
  await tx.execute(
    `UPDATE ${table} SET ${columns.map((column) => column + ' = ?').join(', ')}, _metadata = ?
     WHERE id = ?`,
    [...columns.map((column) => values[column] ?? null), JSON.stringify(metadata), rowId],
  )
}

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

/** The commands and watches of a task space; the Mac uses all of them. */
export type TaskSpace = AccountTasks & {
  /**
   * Sets the planned time of an occurrence with a day, in minutes since midnight, or clears it
   * with null. It shows at once and goes to Focus as a change of the schedule. Over a schedule
   * Focus did not accept, it changes the local side, which stays on this device (ADR-0012).
   */
  setPlannedTime(occurrence: string, minutes: number | null): Promise<void>
}

export function openAccountTasks(ports: TaskSyncPorts): TaskSpace {
  const { database, owner, newId } = ports
  const now = ports.now ?? (() => new Date())
  // Kept changes of a file from an earlier version take the shape of the registry first.
  const upgraded = database
    .writeTransaction(upgradeUnaccepted)
    .catch((error: unknown) => console.error('Steady task file upgrade', error))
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
      const createdAt = now().toISOString()
      const task: TaskOccurrence = {
        id: newId(),
        taskId: newId(),
        title: name,
        completed: false,
        delivery: { state: 'pending' },
        scheduledOn: day,
        plannedTime: null,
        completedAt: null,
      }
      const metadata = () => JSON.stringify({ operation: newId() })
      await upgraded
      await database.writeTransaction(async (tx) => {
        await tx.execute(
          'INSERT INTO tasks (id, owner_id, title, created_at, _metadata) VALUES (?, ?, ?, ?, ?)',
          [task.taskId, owner, name, createdAt, metadata()],
        )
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
      await upgraded
      // The moment of the mark changes with it; unmarking clears it.
      const values = {
        completed: completed ? 1 : 0,
        completed_at: completed ? now().toISOString() : null,
      }
      await database.writeTransaction((tx) =>
        changeGroup(tx, {
          operation: newId(),
          table: 'task_occurrences',
          rowId: occurrence,
          group: 'completed',
          values,
          // Until the user can choose between the local and Focus's completion, it stays.
          joinUnaccepted: false,
        }),
      )
    },
    async setPlannedTime(occurrence, minutes) {
      assertOpen()
      if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 0 && minutes < 1440))
        throw new Error('Время задачи должно быть от 00:00 до 23:59.')
      await upgraded
      await database.writeTransaction(async (tx) => {
        const row = await tx.getOptional<{ scheduled_on: string | null }>(
          'SELECT scheduled_on FROM task_occurrences WHERE id = ?',
          [occurrence],
        )
        // A time of day means nothing without a day.
        if (row && row.scheduled_on === null && minutes !== null)
          throw new Error('Время можно задать только задаче с датой.')
        await changeGroup(tx, {
          operation: newId(),
          table: 'task_occurrences',
          rowId: occurrence,
          group: 'schedule',
          values: { planned_time: minutes },
          joinUnaccepted: true,
        })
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
      void upgraded.then(() => {
        if (watch.signal.aborted) return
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
      })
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
