// Clients installed before this version, each with the schema it had: its own tables know only the
// columns it read then, and it sends operations of that shape. `replication-smoke.ts` checks that
// they still list the tasks a new client creates and that their changes reach the new client.
import {
  column,
  Schema,
  Table,
  UpdateType,
  type CommonPowerSyncDatabase,
  type PowerSyncCredentials,
} from '@powersync/common'

import type { TaskChangeOperation, TaskChangeOutcome } from '../index.ts'

/**
 * The task schema of 106b5e7, verbatim for the synced tables: an iPhone build from before the
 * registry of synced tables (#146).
 */
export const legacyTaskSchema = new Schema({
  tasks: new Table({ owner_id: column.text, title: column.text }, { trackMetadata: true }),
  task_occurrences: new Table(
    {
      task_id: column.text,
      owner_id: column.text,
      scheduled_on: column.text,
      completed: column.integer,
      completed_revision: column.integer,
    },
    { indexes: { day: ['scheduled_on'] }, trackMetadata: true },
  ),
})

/** The occurrences as the clients from before projects and from before labels know them. */
const occurrencesBeforeLabels = new Table(
  {
    owner_id: column.text,
    task_id: column.text,
    scheduled_on: column.text,
    planned_time: column.integer,
    completed: column.integer,
    completed_at: column.text,
    schedule_revision: column.integer,
    completed_revision: column.integer,
  },
  { indexes: { day: ['scheduled_on'] }, trackMetadata: true },
)

/**
 * The task schema of b811554, verbatim for the synced tables: the clients from before projects
 * (#157), which know the priority, the note and the deletion of a task.
 */
export const schemaBeforeProjects = new Schema({
  tasks: new Table(
    {
      owner_id: column.text,
      title: column.text,
      priority: column.text,
      note: column.text,
      created_at: column.text,
      deleted_at: column.text,
      title_revision: column.integer,
      priority_revision: column.integer,
      note_revision: column.integer,
      deleted_revision: column.integer,
    },
    { trackMetadata: true },
  ),
  task_occurrences: occurrencesBeforeLabels,
})

/**
 * The task schema of 2945d16, verbatim for the synced tables: the clients from before labels (#159),
 * which know projects.
 */
export const schemaBeforeLabels = new Schema({
  projects: new Table(
    {
      owner_id: column.text,
      name: column.text,
      color: column.text,
      archived: column.integer,
      created_at: column.text,
      name_revision: column.integer,
      color_revision: column.integer,
      archived_revision: column.integer,
    },
    { trackMetadata: true },
  ),
  tasks: new Table(
    {
      owner_id: column.text,
      title: column.text,
      priority: column.text,
      note: column.text,
      project_id: column.text,
      created_at: column.text,
      deleted_at: column.text,
      title_revision: column.integer,
      priority_revision: column.integer,
      note_revision: column.integer,
      project_revision: column.integer,
      deleted_revision: column.integer,
    },
    { trackMetadata: true },
  ),
  task_occurrences: occurrencesBeforeLabels,
})

export type LegacyTask = { id: string; title: string; completed: boolean }

export function openLegacyClient({
  database,
  credentials,
  applyTaskChanges,
  newId,
  params = {},
}: {
  database: CommonPowerSyncDatabase
  credentials: () => Promise<PowerSyncCredentials | null>
  applyTaskChanges: (
    operations: TaskChangeOperation[],
  ) => Promise<TaskChangeOutcome[] | 'invalid' | null>
  newId: () => string
  /** What it passes to the Sync Streams. */
  params?: Record<string, string>
}) {
  void database.connect(
    {
      fetchCredentials: credentials,
      // The changes of this client, as it sent them: a creation without the columns it leaves empty,
      // or a patch of one group.
      async uploadData(db) {
        const transaction = await db.getNextCrudTransaction()
        if (!transaction) return
        const operations = transaction.crud.map((entry) => {
          const { operation, expected } = JSON.parse(entry.metadata ?? '{}') as {
            operation: string
            expected?: Record<string, number>
          }
          const data = Object.fromEntries(
            Object.entries(entry.opData ?? {})
              .filter(([name, value]) => name !== 'owner_id' && value !== null)
              .map(([name, value]) => [name, name === 'completed' ? value === 1 : value]),
          )
          const change = { id: operation, table: entry.table, row_id: entry.id, data }
          if (entry.op === UpdateType.DELETE) {
            const { data: _data, ...removal } = change
            return { ...removal, op: 'delete' } as TaskChangeOperation
          }
          return (
            entry.op === UpdateType.PUT
              ? { ...change, op: 'put' }
              : { ...change, op: 'patch', expected }
          ) as TaskChangeOperation
        })
        const outcomes = await applyTaskChanges(operations)
        if (!Array.isArray(outcomes) || outcomes.some(({ status }) => status !== 'applied'))
          throw new Error('Focus did not take the changes: ' + JSON.stringify(outcomes))
        await transaction.complete()
      },
    },
    { params },
  )
  const metadata = (expected?: Record<string, number>) =>
    JSON.stringify({ operation: newId(), ...(expected ? { expected } : {}) })
  return {
    /** The tasks of `day` as this client lists them. */
    list: async (day: string) =>
      (
        await database.getAll<{ id: string; title: string; completed: number }>(
          `SELECT o.id, t.title, o.completed FROM task_occurrences o
           JOIN tasks t ON t.id = o.task_id WHERE o.scheduled_on = ? ORDER BY t.title`,
          [day],
        )
      ).map(({ id, title, completed }): LegacyTask => ({ id, title, completed: completed === 1 })),
    /** Marks an occurrence from the revision of the completion it synced. */
    async mark(occurrence: string, completed: boolean) {
      const { completed_revision: revision } = await database.get<{ completed_revision: number }>(
        'SELECT completed_revision FROM task_occurrences WHERE id = ?',
        [occurrence],
      )
      await database.execute(
        'UPDATE task_occurrences SET completed = ?, _metadata = ? WHERE id = ?',
        [completed ? 1 : 0, metadata({ completed: revision }), occurrence],
      )
    },
    /** Renames a task from the revision of the title it synced. */
    async rename(task: string, title: string) {
      const { title_revision: revision } = await database.get<{ title_revision: number }>(
        'SELECT title_revision FROM tasks WHERE id = ?',
        [task],
      )
      await database.execute('UPDATE tasks SET title = ?, _metadata = ? WHERE id = ?', [
        title,
        metadata({ title: revision }),
        task,
      ])
    },
    /** Creates a task for `day` with its occurrence. */
    async create(owner: string, title: string, day: string) {
      const task = newId()
      await database.writeTransaction(async (tx) => {
        await tx.execute('INSERT INTO tasks (id, owner_id, title, _metadata) VALUES (?, ?, ?, ?)', [
          task,
          owner,
          title,
          metadata(),
        ])
        await tx.execute(
          `INSERT INTO task_occurrences (id, owner_id, task_id, scheduled_on, completed, _metadata)
           VALUES (?, ?, ?, ?, 0, ?)`,
          [newId(), owner, task, day, metadata()],
        )
      })
      return task
    },
    /** Undoes the creation of a task: its occurrences and the task go for good. */
    async undo(task: string) {
      await database.writeTransaction(async (tx) => {
        await tx.execute(
          'UPDATE task_occurrences SET _deleted = TRUE, _metadata = ? WHERE task_id = ?',
          [metadata(), task],
        )
        await tx.execute('UPDATE tasks SET _deleted = TRUE, _metadata = ? WHERE id = ?', [
          metadata(),
          task,
        ])
      })
    },
    unsent: async () => (await database.getUploadQueueStats()).count,
    close: () => database.close(),
  }
}
