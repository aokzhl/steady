import { UpdateType, type CommonPowerSyncDatabase, type CrudEntry } from '@powersync/common'

import type {
  TaskChangeOperation,
  TaskChangeOutcome,
  TaskSyncPorts,
} from '../api/task-sync-ports.ts'
import { soundRule } from '../model/recurrence.ts'
import { groupsOf, tableSpec, toWire } from '../model/task-tables.ts'
import {
  revisionsToSend,
  settleFieldChanges,
  type ChangeMetadata,
  type SettledStatus,
} from './field-changes.ts'
import { jwtSubject } from './jwt-subject.ts'
import { isRefusedTask, keepUnaccepted, type Unapplied } from './unaccepted-changes.ts'

/** An entry of the queue transaction: an operation for Focus or an outcome without sending. */
type Prepared =
  | { metadata: ChangeMetadata; operation: TaskChangeOperation }
  | { metadata: ChangeMetadata; operation: null; skip: SettledStatus | null }

/**
 * The Focus operation of a queue entry, built from the registry of its table. A creation sends
 * the columns it was written with; a change sends the columns it changed, null included, with
 * the expected revision of each changed group.
 */
async function prepare(database: CommonPowerSyncDatabase, entry: CrudEntry): Promise<Prepared> {
  const metadata = JSON.parse(entry.metadata ?? '{}') as ChangeMetadata
  const { operation: id } = metadata
  if (!id) throw new Error(`Изменение ${entry.table} без UUID операции.`)
  const spec = tableSpec(entry.table)
  const base = { id, table: entry.table, row_id: entry.id }
  const data = Object.entries(entry.opData ?? {}).filter(([name]) => name in spec.columns)
  const wire = (values: [string, unknown][]) =>
    Object.fromEntries(
      values.map(([name, value]) => [
        name,
        name === 'recurrence' && typeof value === 'string'
          ? soundRule(value)
          : toWire(spec.columns[name], value),
      ]),
    )
  if (entry.op === UpdateType.PUT) {
    // A column the row was written without takes its default in Focus.
    const operation = { ...base, op: 'put', data: wire(data.filter(([, value]) => value != null)) }
    return { metadata, operation: operation as TaskChangeOperation }
  }
  if (entry.op === UpdateType.DELETE)
    return { metadata, operation: { ...base, op: 'delete' } as TaskChangeOperation }
  const revisions = await revisionsToSend(database, metadata)
  if ('skip' in revisions) return { metadata, operation: null, skip: revisions.skip }
  const expected: Record<string, number> = {}
  for (const group of groupsOf(
    spec,
    data.map(([name]) => name),
  )) {
    const revision = revisions.expected[group]
    if (revision === undefined) throw new Error(`Нет ожидаемой ревизии группы ${group}.`)
    expected[group] = revision
  }
  const operation = { ...base, op: 'patch', data: wire(data), expected }
  return { metadata, operation: operation as TaskChangeOperation }
}

/** What is known of a transaction whose sending failed in the middle, for its repeat. */
export type SendingProgress = {
  outcomes: Map<string, TaskChangeOutcome>
  /**
   * The most operations a request may have with this one: a larger one with it was refused as a whole, or
   * got no answer in time.
   */
  sizes: Map<string, number>
}
export const newProgress = (): SendingProgress => ({ outcomes: new Map(), sizes: new Map() })

/** The most operations Focus takes in one request. */
const requestSize = 100

/** A request that fails after this many ms was too long for the network or for Focus, not refused by them. */
const slowRequest = 5000

/**
 * Sends one queue transaction in order and gives the outcomes by the ids of the operations. A larger
 * one, as the deletion of a label of many tasks, goes in several requests, and so does one with
 * operations that depend on the outcome of another (`onlyWith`): without it they are left out. A
 * request that fails is repeated without the ones answered before, which `progress` has; after a restart they
 * all go again, and Focus answers what it has already seen with the stored outcomes. Null and `invalid` are as in
 * `TaskSyncPorts.applyTaskChanges`. Focus answers `invalid` for a whole request and applies none of it, so
 * its halves go again in the same order, until the refusal is of one operation: the others are not lost with
 * it, and what refers to it is refused by itself.
 */
async function send(
  prepared: readonly Prepared[],
  request: (operations: TaskChangeOperation[]) => Promise<TaskChangeOutcome[] | 'invalid' | null>,
  { outcomes, sizes }: SendingProgress = newProgress(),
): Promise<ReadonlyMap<string, TaskChangeOutcome> | null> {
  let part: TaskChangeOperation[] = []
  /** Sends what is collected; false without a session. */
  async function flush() {
    const collected = part
    part = []
    return sendPart(collected)
  }
  async function sendPart(sent: TaskChangeOperation[]): Promise<boolean> {
    const [first] = sent
    if (!first) return true
    const half = Math.ceil(sent.length / 2)
    const inHalves = async () =>
      (await sendPart(sent.slice(0, half))) && (await sendPart(sent.slice(half)))
    // Known from before the failure: asked again on a poor network it would never end.
    if (sent.some(({ id }) => sent.length > (sizes.get(id) ?? sent.length))) return inHalves()
    const smaller = () => sent.forEach(({ id }) => sizes.set(id, half))
    const started = performance.now()
    const answer = await request(sent).catch((error: unknown) => {
      // As long a request would run out of time again and hold back the whole queue.
      if (sent.length > 1 && performance.now() - started >= slowRequest) smaller()
      throw error
    })
    if (answer === null) return false
    if (answer === 'invalid' && sent.length > 1) {
      smaller()
      return inHalves()
    }
    const answers =
      answer === 'invalid'
        ? [{ id: first.id, status: 'rejected', reason: 'invalid' } as const]
        : answer
    for (const outcome of answers) outcomes.set(outcome.id, outcome)
    return true
  }
  for (const { operation, metadata } of prepared) {
    if (!operation || outcomes.has(operation.id)) continue
    const { onlyWith } = metadata
    if (onlyWith !== undefined) {
      if (part.some(({ id }) => id === onlyWith) && !(await flush())) return null
      if (outcomes.get(onlyWith)?.status !== 'applied') continue
    }
    part.push(operation)
    if (part.length === requestSize && !(await flush())) return null
  }
  return (await flush()) ? outcomes : null
}

/** Settles with `request`, or with `closed` as soon as the space closes; starts none after it. */
function unlessClosed<T>(request: () => Promise<T>, closing: AbortSignal) {
  return new Promise<T | 'closed'>((resolve, reject) => {
    const closed = () => resolve('closed')
    if (closing.aborted) return closed()
    closing.addEventListener('abort', closed, { once: true })
    request()
      .then(resolve, reject)
      .finally(() => closing.removeEventListener('abort', closed))
  })
}

/**
 * The results of the time tools Focus refused with their task, to be sent without it: the task may be
 * gone for good since, undone on another device, and its time must not stay on this one alone. The title
 * stays with the time. A task that only this device has, also as Focus has just refused it, keeps its
 * results here.
 */
async function withoutTasks(
  database: CommonPowerSyncDatabase,
  { newId }: Pick<TaskSyncPorts, 'newId'>,
  prepared: readonly Prepared[],
  answers: ReadonlyMap<string, TaskChangeOutcome>,
) {
  const again: { refused: string; sent: Prepared & { operation: TaskChangeOperation } }[] = []
  const refusedNow = new Set(
    prepared.flatMap(({ operation }) =>
      operation?.table === 'tasks' &&
      operation.op === 'put' &&
      answers.get(operation.id)?.status === 'rejected'
        ? operation.row_id
        : [],
    ),
  )
  for (const { metadata, operation } of prepared) {
    if (operation?.table !== 'time_tool_results' || operation.op !== 'put') continue
    const answer = answers.get(operation.id)
    if (answer?.status !== 'rejected' || (answer.reason ?? 'refused') !== 'refused') continue
    const { task_id: task, occurrence_id: _occurrence, ...data } = operation.data
    if (!task || refusedNow.has(task) || (await isRefusedTask(database, task))) continue
    const sent = { metadata, operation: { ...operation, id: newId(), data } }
    again.push({ refused: operation.id, sent })
  }
  return again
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
  { owner, authorized, applyTaskChanges, newId }: TaskSyncPorts,
  closing: AbortSignal,
  progress?: SendingProgress,
): Promise<'sent' | 'signInRequired' | 'closed'> {
  const transaction = await database.getNextCrudTransaction()
  if (!transaction) return 'sent'
  const prepared: Prepared[] = []
  for (const entry of transaction.crud) prepared.push(await prepare(database, entry))
  const ask = (operations: readonly Prepared[], from?: SendingProgress) =>
    unlessClosed(
      () =>
        send(
          operations,
          (part) =>
            authorized(async (access) => {
              // Focus takes the owner from the token: the queue of A must never go out as B.
              if (jwtSubject(access) !== owner)
                throw new Error('Сессия принадлежит другому аккаунту.')
              return applyTaskChanges(access, part)
            }),
          from,
        ),
      closing,
    )
  const first = await ask(prepared, progress)
  if (first === 'closed' || closing.aborted) return 'closed'
  if (!first) return 'signInRequired'
  const again = await withoutTasks(database, { newId }, prepared, first)
  // If it fails, the whole transaction is repeated, and Focus gives the stored outcomes.
  const second = await ask(again.map(({ sent }) => sent))
  if (second === 'closed' || closing.aborted) return 'closed'
  if (!second) return 'signInRequired'
  const answers = new Map(first)
  for (const { refused, sent } of again) {
    const answer = second.get(sent.operation.id)
    if (answer?.status === 'applied') answers.set(refused, answer)
  }
  const settled = transaction.crud.map((entry, index) => {
    const { metadata, operation, ...rest } = prepared[index]!
    if (!operation) {
      const skip = 'skip' in rest ? rest.skip : null
      return { entry, operation: metadata.operation, status: skip, unapplied: skip && skipped }
    }
    const answer = answers.get(operation.id)
    // Left out: the next checkpoint brings back the row it changed or removed here. For a change queued
    // on top of it Focus still has the group as this one found it.
    if (!answer && metadata.onlyWith !== undefined) {
      const revisions =
        operation.op === 'patch' ? (operation.expected as Record<string, number>) : undefined
      const status = revisions ? ('applied' as const) : null
      return { entry, operation: metadata.operation, status, revisions, unapplied: null }
    }
    if (!answer) throw new Error('Focus не ответил на операцию.')
    return {
      entry,
      operation: metadata.operation,
      status: answer.status,
      revisions: answer.status === 'rejected' ? undefined : answer.revisions,
      unapplied: unapplied(answer),
    }
  })
  await database.writeTransaction(async (tx) => {
    await settleFieldChanges(
      tx,
      settled.flatMap(({ operation, status, revisions }) =>
        status ? [{ operation, status, revisions }] : [],
      ),
    )
    for (const { entry, unapplied } of settled)
      if (unapplied) await keepUnaccepted(tx, entry, unapplied)
  })
  // Final answers complete the transaction too, so one refused task never holds back others.
  await transaction.complete()
  return 'sent'
}

const skipped: Unapplied = { status: 'skipped' }

function unapplied(answer: TaskChangeOutcome): Unapplied | null {
  // Focus before the registry answered a refusal without its reason.
  if (answer.status === 'rejected')
    return { status: 'rejected', reason: answer.reason ?? 'refused' }
  if (answer.status !== 'conflict') return null
  return { status: 'conflict', confirmed: answer.confirmed, revisions: answer.revisions }
}
