import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import type { TaskSyncPorts } from '../api/task-sync-ports.ts'
import type { TaskOccurrence } from '../model/task-schema.ts'
import { changesGroup, tableSpec, taskTables, type SyncedTableName } from '../model/task-tables.ts'
import { sessionOwnerProblem } from '../model/time-session.ts'
import {
  anyTask,
  keptChange,
  keptItems,
  listQuery,
  catalogQueries,
  revisionOf,
  hasOpenChildren,
  subtasksQuery,
  toDetails,
  profileQuery,
  toProfile,
  toListedLabel,
  toListedProject,
  reportedTasks,
  type DayRow,
  type EntityRow,
} from './delivery.ts'
import { recordGroupChange, waitsForAnswer, type ChangeMetadata } from './field-changes.ts'
import { syncCredentials } from './sync-credentials.ts'
import {
  insertRow,
  notAccepted,
  notFound,
  notRefused,
  openTaskSpace,
  updateRow,
  type ChangeWriter,
  type GroupChange,
  type TaskSpace,
  type Values,
} from './task-space.ts'
import { readResult } from '../model/time-results.ts'
import { accountQueue, accountResults } from './time-results.ts'
import { readSession } from './time-tools.ts'
import {
  dropSettled,
  dropSettledIn,
  joinUnaccepted,
  stillUnaccepted,
  upgradeUnaccepted,
  type Unaccepted,
} from './unaccepted-changes.ts'
import { newProgress, uploadTaskChanges } from './upload-task-changes.ts'

/** What an operation that creates or removes the row `values` carries; see `ChangeMetadata`. */
const metadataOf = (
  operation: string,
  { task_id: task, period, parent_occurrence_id: parent }: Values,
  onlyWith: string | null = null,
): ChangeMetadata => ({
  operation,
  // A day of a series, or of a subtask of it, waits alone: the others and the task are not changed.
  ...(task && !period && !parent ? { task: String(task) } : {}),
  ...(onlyWith !== null ? { onlyWith } : {}),
})

/**
 * Changes one group of a synced row in the writing transaction: the local row at once, and an
 * operation for Focus with the revision the change was made on. A change of a group that keeps
 * a change Focus did not accept joins its local side when `joinUnaccepted`, without an operation
 * and without touching the synced row, which holds what Focus has; with `replacesUnaccepted` it goes to
 * Focus in its place; otherwise it is refused.
 * Setting the values the row already shows records nothing. A row that every device computes is created
 * by its first change; Focus takes that as a change too, so the ones after it follow it the same way.
 * Returns the recorded operation; null without one.
 */
async function changeGroup(
  tx: Transaction,
  change: GroupChange & { operation: string },
): Promise<string | null> {
  const { table, rowId, group: name, values, computed } = change
  const group = tableSpec(table).groups[name]!
  const refused = await tx.getOptional<{ id: string }>(
    'SELECT id FROM unaccepted_changes WHERE row_table = ? AND row_id = ? AND field_group IS NULL',
    [table, rowId],
  )
  // Choosing between a refused or conflicting change and Focus's value is a later stage.
  if (refused && !change.replacesUnaccepted) throw new Error(notAccepted(table))
  // The answer to a change that still waits comes to what is kept.
  const replaces = change.replacesUnaccepted && !(await waitsForAnswer(tx, rowId, name))
  if (refused && replaces) {
    await tx.execute('DELETE FROM unaccepted_changes WHERE id = ?', [refused.id])
    // Until a checkpoint takes it away, the refused row is still there; it goes from under the view.
    await tx.execute(
      `DELETE FROM ps_data__${table} WHERE id = ? AND json_extract(data, '$.${group.revision}') IS NULL`,
      [rowId],
    )
  }
  const row = await tx.getOptional<Values>(`SELECT * FROM ${table} WHERE id = ?`, [rowId])
  if (!row && computed) {
    if (!changesGroup(group, computed, values)) return null
    const metadata = metadataOf(change.operation, computed)
    await recordGroupChange(tx, metadata, { rowId, group: name, confirmedRevision: 1 })
    const created = { id: rowId, ...computed, ...values }
    await insertRow(tx, table, { ...created, _metadata: JSON.stringify(metadata) })
    return change.operation
  }
  if (!row) throw new Error(notFound(table))
  const kept = await tx.getOptional<Unaccepted>(
    'SELECT * FROM unaccepted_changes WHERE row_table = ? AND row_id = ? AND field_group = ?',
    [table, rowId, name],
  )
  const local = kept ? stillUnaccepted(kept, row) : null
  if (local && !change.joinUnaccepted) throw new Error(notAccepted(table))
  if (!(local && replaces) && !changesGroup(group, { ...row, ...local }, values)) return null
  // While an earlier change of the group is still queued, this one follows it: its answer adds
  // its own values to the local side, and this one's come after them. So the kept change stays for
  // them, also when it differs from Focus's value no more.
  const settled = kept !== null && !(await waitsForAnswer(tx, rowId, name))
  if (settled && local && !replaces) {
    await joinUnaccepted(tx, kept, row, values)
    return null
  }
  // A conflict that no longer matters, or that ends so, gave this device the revision Focus holds.
  if (settled) await tx.execute('DELETE FROM unaccepted_changes WHERE id = ?', [kept.id])
  const { onlyWith } = change
  const metadata: ChangeMetadata = {
    operation: change.operation,
    ...(onlyWith ? { onlyWith } : {}),
  }
  await recordGroupChange(tx, metadata, {
    rowId,
    group: name,
    confirmedRevision: Math.max(
      change.basedOn ?? revisionOf(row[group.revision]),
      kept?.confirmed_revision ?? 0,
    ),
  })
  await updateRow(tx, table, rowId, { ...values, _metadata: JSON.stringify(metadata) })
  return change.operation
}

/**
 * Removes a synced row with its operation for Focus and what this device keeps of its changes.
 * Changes that still wait in the queue leave before it or are skipped. A refused creation has
 * only its kept copy and nothing to send.
 */
async function removeRow(
  tx: Transaction,
  {
    table,
    rowId,
    operation,
    onlyWith,
  }: {
    table: SyncedTableName
    rowId: string
    operation: string
    onlyWith: string | null | undefined
  },
) {
  await tx.execute('DELETE FROM unaccepted_changes WHERE row_table = ? AND row_id = ?', [
    table,
    rowId,
  ])
  await tx.execute('DELETE FROM field_changes WHERE row_id = ?', [rowId])
  const row = await tx.getOptional<Values>(`SELECT * FROM ${table} WHERE id = ?`, [rowId])
  const metadata = metadataOf(operation, row ?? {}, onlyWith)
  // PowerSync deletes a row so when the deletion carries metadata.
  await tx.execute(`UPDATE ${table} SET _deleted = TRUE, _metadata = ? WHERE id = ?`, [
    JSON.stringify(metadata),
    rowId,
  ])
}

/**
 * Forgets a task whose creation Focus refused, with its occurrences, labels and subtasks. Until the next checkpoint the
 * rows are still in the synced tables: they go from under the views, so nothing is queued.
 */
async function discardRefused(tx: Transaction, task: string) {
  const refused = await tx.getOptional(
    `SELECT id FROM unaccepted_changes
     WHERE row_table = 'tasks' AND row_id = ? AND field_group IS NULL`,
    [task],
  )
  if (!refused) throw new Error(notRefused)
  const owner = (await readSession(tx))?.owner
  const parts = await tx.getAll<{ id: string }>(
    `WITH gone (id) AS (
       SELECT ? UNION SELECT id FROM tasks WHERE parent_id = ?
       UNION SELECT row_id FROM unaccepted_changes WHERE row_table = 'tasks'
         AND field_group IS NULL AND json_extract(local_values, '$.parent_id') = ?)
     SELECT id FROM gone
     UNION SELECT id FROM task_occurrences WHERE task_id IN (SELECT id FROM gone)
     UNION SELECT id FROM task_labels WHERE task_id IN (SELECT id FROM gone)
     UNION SELECT row_id FROM unaccepted_changes
       WHERE row_table IN ('task_occurrences', 'task_labels')
       AND field_group IS NULL
       AND json_extract(local_values, '$.task_id') IN (SELECT id FROM gone)`,
    [task, task, task],
  )
  if (parts.some(({ id }) => id === owner?.task)) throw new Error(sessionOwnerProblem)
  for (const { id } of parts) {
    await tx.execute('DELETE FROM unaccepted_changes WHERE row_id = ?', [id])
    await tx.execute('DELETE FROM field_changes WHERE row_id = ?', [id])
    for (const table of ['task_labels', 'task_occurrences', 'tasks'])
      await tx.execute(`DELETE FROM ps_data__${table} WHERE id = ?`, [id])
  }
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

/**
 * The commands of an account task space that the installed iPhone build uses. Kept for its
 * tests, which fake the space with a literal of this type; new code uses `TaskSpace`.
 */
export type AccountTasks = {
  createTask(input: { title: string; day: string }): Promise<TaskOccurrence>
  setCompleted(occurrence: string, completed: boolean): Promise<void>
  watchDay(
    day: string,
    listener: (tasks: TaskOccurrence[]) => void,
    onError?: (error: Error) => void,
  ): () => void
  unsentChanges(): Promise<number>
  close(): Promise<void>
}

export type { TaskSpace }

/**
 * Writes of an account: every write carries a new operation for Focus in `_metadata`, which
 * PowerSync puts into the upload queue.
 */
export function accountWriter(newId: () => string): ChangeWriter {
  return {
    insert: (tx, table, values) =>
      insertRow(tx, table, {
        ...values,
        // A result waits by itself: its task has nothing to send.
        _metadata: JSON.stringify(metadataOf(newId(), table === 'time_tool_results' ? {} : values)),
      }),
    change: (tx, change) => changeGroup(tx, { ...change, operation: newId() }),
    remove: (tx, table, rowId, onlyWith) =>
      removeRow(tx, { table, rowId, operation: newId(), onlyWith }),
  }
}

export function openAccountTasks(ports: TaskSyncPorts): TaskSpace {
  const { database, owner, newId } = ports
  const now = ports.now ?? (() => new Date())
  // Kept changes of a file from an earlier version take the shape of the registry first.
  const upgraded = database
    .writeTransaction(async (tx) => {
      await upgradeUnaccepted(tx)
      await dropSettled(tx)
    })
    .catch((error: unknown) => console.error('Steady task file upgrade', error))
  // Whether the last upload attempt found no session; listed pending changes then need a sign-in.
  let signInRequired = false
  const core = openTaskSpace<DayRow, EntityRow>({
    database,
    owner,
    newId,
    now,
    monotonic: ports.monotonic,
    overRestart: ports.overRestart,
    after: ports.after,
    writer: accountWriter(newId),
    timeZone: ports.timeZone,
    listing: {
      query: listQuery,
      subtasks: subtasksQuery,
      mayDiffer: keptChange,
      differing: keptItems,
      hasOpenChildren,
      toOccurrence(row, catalog) {
        const {
          deliveries: _deliveries,
          revisions: _revisions,
          note: _note,
          pomodoroPlan: _pomodoroPlan,
          parentPlan: _parentPlan,
          ...occurrence
        } = toDetails(row, catalog, signInRequired)
        return occurrence
      },
      toDetails: (row, catalog) => toDetails(row, catalog, signInRequired),
      catalog: catalogQueries,
      toProject: (row) => toListedProject(row, signInRequired),
      toLabel: (row) => toListedLabel(row, signInRequired),
      anyTask,
      created: { state: 'pending' },
      profile: profileQuery,
      toProfile: (row) => toProfile(row, signInRequired),
      results: accountResults,
      toResult: (row) => readResult(row, signInRequired),
      reported: reportedTasks,
      resultsQueue: accountQueue,
      toResultsQueue: (counts) => ({
        ...counts,
        signInRequired: signInRequired && counts.waiting > 0,
      }),
    },
    ready: upgraded,
  })
  const { assertOpen } = core
  // Aborts once the space closes: its commands, watches and Focus answers end with it.
  const closing = new AbortController()
  // A checkpoint may bring what a kept conflict asked for.
  let settling: Promise<void> = Promise.resolve()
  database.onChange(
    {
      onChange() {
        if (core.closed) return
        settling = dropSettledIn(database).catch((error: unknown) => {
          if (!core.closed) console.error('Steady kept conflicts', error)
        })
        return settling
      },
    },
    { tables: Object.keys(taskTables), signal: closing.signal },
  )
  function setSignInRequired(value: boolean) {
    if (signInRequired === value) return
    signInRequired = value
    core.relist()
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
    const progress = newProgress()
    for (let failures = 0; ;) {
      assertOpen()
      let result: 'sent' | 'signInRequired' | 'closed' | 'failed'
      try {
        result = await uploadTaskChanges(db, ports, closing.signal, progress)
      } catch (error) {
        if (core.closed) throw error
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
    .connect(
      {
        // A token that arrives after closing is not handed to the sync connection.
        fetchCredentials: async () => {
          const issued = core.closed ? null : await credentials()
          return core.closed ? null : issued
        },
        uploadData,
      },
      {
        ...ports.syncDelays,
        // The Sync Streams of these names give their rows only to clients that ask so.
        params: {
          deleted_tasks: '1',
          subtasks: '1',
          series: '1',
          weeks: '1',
          time_results: '1',
          profile: '1',
        },
      },
    )
    .catch((error: unknown) => console.error('Steady task sync', error))

  return {
    ...core.space,
    async discardRefused(task) {
      assertOpen()
      await upgraded
      await database.writeTransaction((tx) => discardRefused(tx, task))
    },
    sendNow() {
      assertOpen()
      pause?.abort()
    },
    async unsentChanges() {
      assertOpen()
      return (await database.getUploadQueueStats()).count
    },
    async close() {
      if (core.closed) return
      core.end()
      closing.abort()
      pause?.abort()
      stopListening()
      await settling
      // Closing keeps the file and its upload queue for the next sign-in.
      await core.closeFile()
    },
  }
}
