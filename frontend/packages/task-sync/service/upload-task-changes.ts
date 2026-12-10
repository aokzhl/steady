import { UpdateType, type CommonPowerSyncDatabase, type CrudEntry } from '@powersync/common'

import type {
  TaskChangeOperation,
  TaskChangeOutcome,
  TaskSyncPorts,
} from '../api/task-sync-ports.ts'
import type { RefusalReason } from '../model/task-schema.ts'
import {
  revisionsToSend,
  settleFieldChanges,
  type ChangeMetadata,
  type SettledStatus,
} from './field-changes.ts'
import { jwtSubject } from './jwt-subject.ts'
import { keepUnaccepted, type Unapplied } from './unaccepted-changes.ts'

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

/** Settles with `request`, or with `closed` as soon as the space closes. */
function unlessClosed<T>(request: Promise<T>, closing: AbortSignal) {
  return new Promise<T | 'closed'>((resolve, reject) => {
    const closed = () => resolve('closed')
    if (closing.aborted) return closed()
    closing.addEventListener('abort', closed, { once: true })
    request.then(resolve, reject).finally(() => closing.removeEventListener('abort', closed))
  })
}

/**
 * Sends the oldest queue transaction and completes it once Focus has answered every operation:
 * applied, or finally not accepted, which keeps the local value in `unaccepted_changes`.
 * Answers `signInRequired` without a session; throwing keeps the transaction for a retry.
 * Once `closing` aborts, the space no longer waits for Focus and drops its answer: the
 * transaction stays queued in the file, and Focus answers its retry with the stored outcome.
 */
export async function uploadTaskChanges(
  database: CommonPowerSyncDatabase,
  { owner, authorized, applyTaskChanges }: TaskSyncPorts,
  closing: AbortSignal,
): Promise<'sent' | 'signInRequired' | 'closed'> {
  const transaction = await database.getNextCrudTransaction()
  if (!transaction) return 'sent'
  const prepared: Prepared[] = []
  for (const entry of transaction.crud) prepared.push(await prepare(database, entry))
  const operations = prepared.flatMap((entry) => (entry.operation ? [entry.operation] : []))
  const outcomes =
    operations.length === 0
      ? []
      : await unlessClosed(
          authorized(async (access) => {
            // Focus takes the owner from the token: the queue of A must never go out as B.
            if (jwtSubject(access) !== owner)
              throw new Error('Сессия принадлежит другому аккаунту.')
            return applyTaskChanges(access, operations)
          }),
          closing,
        )
  if (outcomes === 'closed' || closing.aborted) return 'closed'
  if (!outcomes) return 'signInRequired'
  const answers = new Map(
    outcomes === 'invalid'
      ? operations.map(({ id }) => [id, { id, status: 'rejected' } as TaskChangeOutcome] as const)
      : outcomes.map((outcome) => [outcome.id, outcome] as const),
  )
  const answered = transaction.crud.map((entry, index) => {
    const { metadata, operation, ...rest } = prepared[index]!
    if (!operation) {
      const skip = 'skip' in rest ? rest.skip : null
      return { entry, operation: metadata.operation, status: skip, unapplied: skip && skipped }
    }
    const answer = answers.get(operation.id)
    if (!answer) throw new Error('Focus не ответил на операцию.')
    return {
      entry,
      operation: metadata.operation,
      status: answer.status,
      revisions: answer.status === 'rejected' ? undefined : answer.revisions,
      unapplied: unapplied(answer, outcomes === 'invalid' ? 'invalid' : 'refused'),
    }
  })
  await database.writeTransaction(async (tx) => {
    await settleFieldChanges(
      tx,
      answered.flatMap(({ operation, status, revisions }) =>
        status ? [{ operation, status, revisions }] : [],
      ),
    )
    for (const { entry, unapplied } of answered)
      if (unapplied) await keepUnaccepted(tx, entry, unapplied)
  })
  // Final answers complete the transaction too, so one refused task never holds back others.
  await transaction.complete()
  return 'sent'
}

const skipped: Unapplied = { status: 'skipped' }

function unapplied(answer: TaskChangeOutcome, reason: RefusalReason): Unapplied | null {
  if (answer.status === 'rejected') return { status: 'rejected', reason }
  if (answer.status !== 'conflict') return null
  const confirmed = answer.confirmed.completed
  const revision = answer.revisions.completed
  if (typeof confirmed !== 'boolean' || revision === undefined) return null
  return { status: 'conflict', confirmed, revision }
}
