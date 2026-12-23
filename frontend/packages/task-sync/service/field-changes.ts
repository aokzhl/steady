import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

/**
 * What a queued change carries in `_metadata` next to its operation UUID, keyed by group.
 *
 * Focus applies a change only while each changed group still has the revision the change
 * was made on (ADR-0012). A change made on a confirmed value knows that revision at once.
 * A change made on top of this device's earlier change of the same group, still unconfirmed,
 * names that change in `after` instead: its revision comes from Focus's answer to it.
 * Repeated offline changes therefore reach Focus as a chain, not as conflicts with each other.
 * When Focus does not accept a change, the ones queued after it are not sent either: they change
 * the local side of the unaccepted change.
 */
export type ChangeMetadata = {
  operation: string
  expected?: Record<string, number>
  after?: Record<string, string>
  /** The task whose row of another table was created or removed, to tell that it still waits. */
  task?: string
  /**
   * The operation of the same transaction this one is part of: it is sent only once Focus applied
   * that one. So a deletion of a label that gave way leaves the label on its tasks, and a repeat that
   * did leaves the day of the task.
   */
  onlyWith?: string
}

/** How Focus answered a change; `pending` until it has. */
export type SettledStatus = 'applied' | 'rejected' | 'conflict'
type GroupChange = { id: string; status: 'pending' | SettledStatus; revision: number | null }

/** Whether a change of the group `group` of `rowId` is still queued. */
export async function waitsForAnswer(tx: Transaction, rowId: string, group: string) {
  const pending = await tx.getOptional(
    "SELECT id FROM field_changes WHERE row_id = ? AND field = ? AND status = 'pending'",
    [rowId, group],
  )
  return pending !== null
}

/**
 * Records a change of the group `group` of `rowId` inside the writing transaction and adds
 * what it was made on to `metadata`. `confirmedRevision` is the group's revision in the synced
 * row.
 */
export async function recordGroupChange(
  tx: Transaction,
  metadata: ChangeMetadata,
  change: { rowId: string; group: string; confirmedRevision: number },
): Promise<void> {
  const { operation } = metadata
  const { rowId, group } = change
  const last = await tx.getOptional<GroupChange>(
    `SELECT id, status, revision FROM field_changes
     WHERE row_id = ? AND field = ? ORDER BY sequence DESC LIMIT 1`,
    [rowId, group],
  )
  if (last?.status === 'pending') {
    metadata.after = { ...metadata.after, [group]: last.id }
  } else {
    // Until the checkpoint with an applied change arrives, the synced row is older than it.
    const applied = last?.status === 'applied' ? (last.revision ?? 0) : 0
    metadata.expected = {
      ...metadata.expected,
      [group]: Math.max(change.confirmedRevision, applied),
    }
    // Changes are settled in order, so every earlier change of the group is settled too.
    await tx.execute('DELETE FROM field_changes WHERE row_id = ? AND field = ?', [rowId, group])
  }
  const { next } = await tx.get<{ next: number }>(
    'SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM field_changes',
  )
  await tx.execute(
    `INSERT INTO field_changes (id, row_id, field, sequence, status)
     VALUES (?, ?, ?, ?, 'pending')`,
    [operation, rowId, group, next],
  )
}

/**
 * The revisions a queued change goes to Focus with. When Focus did not apply a change it
 * was made on, the change is not sent and takes `skip` as its own outcome.
 */
export async function revisionsToSend(
  database: CommonPowerSyncDatabase,
  metadata: ChangeMetadata,
): Promise<{ expected: Record<string, number> } | { skip: 'rejected' | 'conflict' | null }> {
  const expected = { ...metadata.expected }
  for (const [group, operation] of Object.entries(metadata.after ?? {})) {
    const previous = await database.getOptional<GroupChange>(
      'SELECT id, status, revision FROM field_changes WHERE id = ?',
      [operation],
    )
    // A later change cleared the chain, which it does only after this change was settled:
    // the queue is retrying a transaction whose answer was already kept.
    if (!previous) return { skip: null }
    // The queue sends in order, so the previous change is settled before this one leaves.
    if (previous.status === 'pending') throw new Error('Предыдущее изменение ещё не отправлено.')
    if (previous.status !== 'applied' || previous.revision === null)
      return { skip: previous.status === 'rejected' ? 'rejected' : 'conflict' }
    expected[group] = previous.revision
  }
  return { expected }
}

/**
 * Keeps how Focus answered each change. The rows stay until the next change of the same
 * group, so a transaction retried after its answer was kept still finds what it was made on.
 */
export async function settleFieldChanges(
  tx: Transaction,
  settled: {
    operation: string
    status: SettledStatus
    revisions?: Record<string, number> | undefined
  }[],
) {
  for (const { operation, status, revisions } of settled) {
    const change = await tx.getOptional<{ field: string }>(
      'SELECT field FROM field_changes WHERE id = ?',
      [operation],
    )
    if (change)
      await tx.execute('UPDATE field_changes SET status = ?, revision = ? WHERE id = ?', [
        status,
        status === 'applied' ? (revisions?.[change.field] ?? null) : null,
        operation,
      ])
  }
}
