import { UpdateType, type CommonPowerSyncDatabase, type CrudEntry } from '@powersync/common'

import type { TaskChangeOperation, TaskSyncPorts } from '../api/task-sync-ports.ts'
import {
  revisionsToSend,
  settleFieldChanges,
  type ChangeMetadata,
  type SettledStatus,
} from './field-changes.ts'
import { jwtSubject } from './jwt-subject.ts'

/** An entry of the queue transaction: an operation for Focus or an outcome without sending. */
type Prepared =
  | { metadata: ChangeMetadata; operation: TaskChangeOperation }
  | { metadata: ChangeMetadata; operation: null; skip: SettledStatus | null }

async function prepare(database: CommonPowerSyncDatabase, entry: CrudEntry): Promise<Prepared> {
  const metadata = JSON.parse(entry.metadata ?? '{}') as ChangeMetadata
  const { operation: id } = metadata
  const data = entry.opData ?? {}
  if (!id) throw new Error(`Изменение ${entry.table} без UUID операции.`)
  if (entry.op === UpdateType.PUT && entry.table === 'tasks')
    return {
      metadata,
      operation: { id, table: 'tasks', op: 'put', row_id: entry.id, data: { title: data.title } },
    }
  if (entry.op === UpdateType.PUT && entry.table === 'task_occurrences')
    return {
      metadata,
      operation: {
        id,
        table: 'task_occurrences',
        op: 'put',
        row_id: entry.id,
        data: {
          task_id: data.task_id,
          scheduled_on: data.scheduled_on,
          completed: data.completed === 1,
        },
      },
    }
  if (entry.op === UpdateType.PATCH && entry.table === 'task_occurrences' && 'completed' in data) {
    const revisions = await revisionsToSend(database, metadata)
    if ('skip' in revisions) return { metadata, operation: null, skip: revisions.skip }
    const { completed } = revisions.expected
    if (completed === undefined) throw new Error('Нет ожидаемой ревизии выполнения.')
    return {
      metadata,
      operation: {
        id,
        table: 'task_occurrences',
        op: 'patch',
        row_id: entry.id,
        data: { completed: data.completed === 1 },
        expected: { completed },
      },
    }
  }
  throw new Error(`Отправка ${entry.op} в ${entry.table} не поддерживается.`)
}

/** Sends the oldest queue transaction; throwing keeps it queued for a later attempt. */
export async function uploadTaskChanges(
  database: CommonPowerSyncDatabase,
  { owner, authorized, applyTaskChanges }: TaskSyncPorts,
) {
  const transaction = await database.getNextCrudTransaction()
  if (!transaction) return
  const prepared: Prepared[] = []
  for (const entry of transaction.crud) prepared.push(await prepare(database, entry))
  const operations = prepared.flatMap((entry) => (entry.operation ? [entry.operation] : []))
  const outcomes =
    operations.length === 0
      ? []
      : await authorized(async (access) => {
          // Focus takes the owner from the token: the queue of A must never go out as B.
          if (jwtSubject(access) !== owner) throw new Error('Сессия принадлежит другому аккаунту.')
          return applyTaskChanges(access, operations)
        })
  if (!outcomes) throw new Error('Нет сессии для отправки изменений.')
  const answers = new Map(outcomes.map((outcome) => [outcome.id, outcome]))
  await settleFieldChanges(
    database,
    prepared.flatMap((entry) => {
      const { operation } = entry.metadata
      if (!entry.operation) return entry.skip ? [{ operation, status: entry.skip }] : []
      const answer = answers.get(entry.operation.id)
      if (!answer) throw new Error('Focus не ответил на операцию.')
      const revisions = answer.status === 'rejected' ? undefined : answer.revisions
      return [{ operation, status: answer.status, revisions }]
    }),
  )
  // Rejections and conflicts are final: the next checkpoint brings the confirmed value,
  // and delivery states keep the local one with its reason in a later slice.
  await transaction.complete()
}
