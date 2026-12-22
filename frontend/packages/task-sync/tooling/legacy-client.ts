// A client with the schema of the version before the registry of synced tables (106b5e7), as an
// iPhone build installed before #146 has it: its own tables know only the columns it read then,
// and it sends operations of that shape. `replication-smoke.ts` checks that it still lists
// today's tasks a new client creates and that its marks reach the new client.
import {
  column,
  Schema,
  Table,
  type CommonPowerSyncDatabase,
  type PowerSyncCredentials,
} from '@powersync/common'

import type { TaskChangeOperation, TaskChangeOutcome } from '../index.ts'

/** The task schema of 106b5e7, verbatim for the synced tables. */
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

export type LegacyTask = { id: string; title: string; completed: boolean }

export function openLegacyClient({
  database,
  credentials,
  applyTaskChanges,
  newId,
}: {
  database: CommonPowerSyncDatabase
  credentials: () => Promise<PowerSyncCredentials | null>
  applyTaskChanges: (
    operations: TaskChangeOperation[],
  ) => Promise<TaskChangeOutcome[] | 'invalid' | null>
  newId: () => string
}) {
  void database.connect({
    fetchCredentials: credentials,
    // The marks of this client, as it sent them: a patch of the completion alone.
    async uploadData(db) {
      const transaction = await db.getNextCrudTransaction()
      if (!transaction) return
      const operations = transaction.crud.map((entry) => {
        const { operation, expected } = JSON.parse(entry.metadata ?? '{}') as {
          operation: string
          expected: { completed: number }
        }
        return {
          id: operation,
          table: 'task_occurrences',
          op: 'patch',
          row_id: entry.id,
          data: { completed: entry.opData?.completed === 1 },
          expected,
        } as TaskChangeOperation
      })
      const outcomes = await applyTaskChanges(operations)
      if (!Array.isArray(outcomes)) throw new Error('Focus did not take the marks: ' + outcomes)
      await transaction.complete()
    },
  })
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
        [
          completed ? 1 : 0,
          JSON.stringify({ operation: newId(), expected: { completed: revision } }),
          occurrence,
        ],
      )
    },
    unsent: async () => (await database.getUploadQueueStats()).count,
    close: () => database.close(),
  }
}
