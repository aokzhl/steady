import type { TaskSyncPorts } from '../api/task-sync-ports.ts'
import type { TaskOccurrence } from '../model/task-schema.ts'
import { syncCredentials } from './sync-credentials.ts'

const dayQuery = `SELECT o.id, o.task_id, t.title, o.completed
  FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
  WHERE o.scheduled_on = ?
  ORDER BY t.title, o.id`

type DayRow = { id: string; task_id: string; title: string; completed: number }

export type AccountTasks = {
  /** Calls `listener` with the day's tasks now and after every local or synced change. */
  watchDay(
    day: string,
    listener: (tasks: TaskOccurrence[]) => void,
    onError?: (error: Error) => void,
  ): () => void
  close(): Promise<void>
}

export function openAccountTasks({ database, ...account }: TaskSyncPorts): AccountTasks {
  const watches = new Set<AbortController>()
  let closed = false
  void database.connect({
    fetchCredentials: syncCredentials(account),
    // Local task writes arrive in later slices; nothing is queued yet.
    uploadData: async () => {},
  })

  return {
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
