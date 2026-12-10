import type { TaskSyncPorts } from '../api/task-sync-ports.ts'
import type { TaskOccurrence } from '../model/task-schema.ts'
import { recordFieldChange } from './field-changes.ts'
import { syncCredentials } from './sync-credentials.ts'
import { uploadTaskChanges } from './upload-task-changes.ts'

const dayQuery = `SELECT o.id, o.task_id, t.title, o.completed
  FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
  WHERE o.scheduled_on = ?
  ORDER BY t.title, o.id`

type DayRow = { id: string; task_id: string; title: string; completed: number }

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
  let closed = false
  database
    .connect({
      fetchCredentials: syncCredentials(ports),
      uploadData: (db) => uploadTaskChanges(db, ports),
    })
    .catch((error: unknown) => console.error('Steady task sync', error))

  return {
    async createTask({ title, day }) {
      if (closed) throw new Error('Пространство задач закрыто.')
      const name = title.trim()
      if (name.length < 1 || name.length > 500)
        throw new Error('Название задачи должно содержать от 1 до 500 символов.')
      if (!calendarDay.test(day)) throw new Error('Дата задачи должна быть в формате ГГГГ-ММ-ДД.')
      const task = { id: newId(), taskId: newId(), title: name, completed: false }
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
      if (closed) throw new Error('Пространство задач закрыто.')
      await database.writeTransaction(async (tx) => {
        const row = await tx.getOptional<{ completed: number; completed_revision: number | null }>(
          'SELECT completed, completed_revision FROM task_occurrences WHERE id = ?',
          [occurrence],
        )
        if (!row) throw new Error('Задача не найдена.')
        if ((row.completed === 1) === completed) return
        const metadata = await recordFieldChange(tx, {
          operation: newId(),
          rowId: occurrence,
          field: 'completed',
          // Focus creates an occurrence at revision 1; a local one has none until it syncs.
          confirmedRevision: row.completed_revision ?? 1,
        })
        await tx.execute('UPDATE task_occurrences SET completed = ?, _metadata = ? WHERE id = ?', [
          completed ? 1 : 0,
          JSON.stringify(metadata),
          occurrence,
        ])
      })
    },
    watchDay(day, listener, onError) {
      const watch = new AbortController()
      watches.add(watch)
      database.watch(
        dayQuery,
        [day],
        {
          onResult: (result) => {
            if (watch.signal.aborted) return
            const rows = (result.rows?._array ?? []) as DayRow[]
            listener(
              rows.map((row) => ({
                id: row.id,
                taskId: row.task_id,
                title: row.title,
                completed: row.completed === 1,
              })),
            )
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
      return (await database.getUploadQueueStats()).count
    },
    async close() {
      if (closed) return
      closed = true
      for (const watch of watches) watch.abort()
      watches.clear()
      // Closing keeps the file and its upload queue for the next sign-in.
      await database.close()
    },
  }
}
