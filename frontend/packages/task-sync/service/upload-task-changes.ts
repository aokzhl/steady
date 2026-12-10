import { UpdateType, type CommonPowerSyncDatabase, type CrudEntry } from '@powersync/common'

import type { TaskChangeOperation, TaskSyncPorts } from '../api/task-sync-ports.ts'
import { jwtSubject } from './jwt-subject.ts'

function toOperation(entry: CrudEntry): TaskChangeOperation {
  const { operation } = JSON.parse(entry.metadata ?? '{}') as { operation?: string }
  const data = entry.opData ?? {}
  if (entry.op !== UpdateType.PUT || !operation)
    throw new Error(`Отправка ${entry.op} в ${entry.table} пока не поддерживается.`)
  if (entry.table === 'tasks')
    return {
      id: operation,
      table: 'tasks',
      op: 'put',
      row_id: entry.id,
      data: { title: data.title },
    }
  if (entry.table === 'task_occurrences')
    return {
      id: operation,
      table: 'task_occurrences',
      op: 'put',
      row_id: entry.id,
      data: {
        task_id: data.task_id,
        scheduled_on: data.scheduled_on,
        completed: data.completed === 1,
      },
    }
  throw new Error(`Отправка в ${entry.table} не поддерживается.`)
}

/** Sends the oldest queue transaction; throwing keeps it queued for a later attempt. */
export async function uploadTaskChanges(
  database: CommonPowerSyncDatabase,
  { owner, authorized, applyTaskChanges }: TaskSyncPorts,
) {
  const transaction = await database.getNextCrudTransaction()
  if (!transaction) return
  const operations = transaction.crud.map(toOperation)
  const outcomes = await authorized(async (access) => {
    // Focus takes the owner from the token: the queue of A must never go out as B.
    if (jwtSubject(access) !== owner) throw new Error('Сессия принадлежит другому аккаунту.')
    return applyTaskChanges(access, operations)
  })
  if (!outcomes) throw new Error('Нет сессии для отправки изменений.')
  // A rejection is final; delivery states keep its reason in a later slice.
  await transaction.complete()
}
