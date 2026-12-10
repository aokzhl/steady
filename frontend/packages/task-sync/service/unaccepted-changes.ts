import { UpdateType, type CrudEntry, type Transaction } from '@powersync/common'

import type { RefusalReason } from '../model/task-schema.ts'

/** How Focus finally answered a queued change it did not apply. */
export type Unapplied =
  | { status: 'rejected'; reason: RefusalReason }
  | { status: 'conflict'; confirmed: boolean; revision: number }
  /** Not sent: it was made on top of a change that Focus did not apply. */
  | { status: 'skipped' }

/**
 * Keeps the local value of an occurrence and why Focus did not accept it in
 * `unaccepted_changes`, inside the transaction that completes the queue entry. The next
 * checkpoint replaces the synced rows with what Focus holds; this row keeps the local side.
 */
export async function keepUnaccepted(tx: Transaction, entry: CrudEntry, answer: Unapplied) {
  if (entry.table !== 'task_occurrences') return
  const data = entry.opData ?? {}
  const completed = data.completed === 1 || data.completed === true ? 1 : 0
  const kept = await tx.getOptional<{ id: string }>(
    'SELECT id FROM unaccepted_changes WHERE id = ?',
    [entry.id],
  )
  if (answer.status === 'skipped') {
    // Changes made on top of an unaccepted one are its local variant (ADR-0012).
    if (kept)
      await tx.execute('UPDATE unaccepted_changes SET completed = ? WHERE id = ?', [
        completed,
        entry.id,
      ])
    return
  }
  if (kept) {
    // A refused creation stays refused; later changes of it only update the local value.
    await tx.execute('UPDATE unaccepted_changes SET completed = ? WHERE id = ?', [
      completed,
      entry.id,
    ])
    return
  }
  if (answer.status === 'conflict') {
    await tx.execute(
      `INSERT INTO unaccepted_changes (id, completed, reason, confirmed, confirmed_revision)
       VALUES (?, ?, 'conflict', ?, ?)`,
      [entry.id, completed, answer.confirmed ? 1 : 0, answer.revision],
    )
    return
  }
  if (entry.op === UpdateType.PUT) {
    // The synced rows of a refused creation disappear at the next checkpoint.
    const task = await tx.getOptional<{ title: string }>('SELECT title FROM tasks WHERE id = ?', [
      data.task_id,
    ])
    await tx.execute(
      `INSERT INTO unaccepted_changes (id, task_id, title, scheduled_on, completed, reason)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [entry.id, data.task_id, task?.title ?? null, data.scheduled_on, completed, answer.reason],
    )
    return
  }
  await tx.execute('INSERT INTO unaccepted_changes (id, completed, reason) VALUES (?, ?, ?)', [
    entry.id,
    completed,
    answer.reason,
  ])
}
