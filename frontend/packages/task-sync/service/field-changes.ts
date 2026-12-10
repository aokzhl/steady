import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

/**
 * What a queued field change carries in `_metadata` next to its operation UUID.
 *
 * Focus applies a change only while each changed field still has the revision the change
 * was made on (ADR-0012). A change made on a confirmed value knows that revision at once.
 * A change made on top of this device's earlier change of the same field, still unconfirmed,
 * names that change in `after` instead: its revision comes from Focus's answer to it.
 * Repeated offline marks therefore reach Focus as a chain, not as conflicts with each other.
 */
export type ChangeMetadata = {
  operation: string
  expected?: Record<string, number>
  after?: Record<string, string>
}

/** How Focus answered a change; `pending` until it has. */
export type SettledStatus = 'applied' | 'rejected' | 'conflict'
type FieldChange = { id: string; status: 'pending' | SettledStatus; revision: number | null }

/**
 * Records a change of one field of `rowId` inside the writing transaction.
 * `confirmedRevision` is the field's revision in the synced row.
 */
export async function recordFieldChange(
  tx: Transaction,
  change: { operation: string; rowId: string; field: string; confirmedRevision: number },
): Promise<ChangeMetadata> {
  const { operation, rowId, field } = change
  const last = await tx.getOptional<FieldChange>(
    `SELECT id, status, revision FROM field_changes
     WHERE row_id = ? AND field = ? ORDER BY sequence DESC LIMIT 1`,
    [rowId, field],
  )
  const metadata: ChangeMetadata = { operation }
  if (last?.status === 'pending') {
    metadata.after = { [field]: last.id }
  } else {
    // Until the checkpoint with an applied change arrives, the synced row is older than it.
    const applied = last?.status === 'applied' ? (last.revision ?? 0) : 0
    metadata.expected = { [field]: Math.max(change.confirmedRevision, applied) }
    // Changes are settled in order, so every earlier change of the field is settled too.
    await tx.execute('DELETE FROM field_changes WHERE row_id = ? AND field = ?', [rowId, field])
  }
  const { next } = await tx.get<{ next: number }>(
    'SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM field_changes',
  )
  await tx.execute(
    `INSERT INTO field_changes (id, row_id, field, sequence, status)
     VALUES (?, ?, ?, ?, 'pending')`,
    [operation, rowId, field, next],
  )
  return metadata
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
  for (const [field, operation] of Object.entries(metadata.after ?? {})) {
    const previous = await database.getOptional<FieldChange>(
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
    expected[field] = previous.revision
  }
  return { expected }
}

/**
 * Keeps how Focus answered each change. The rows stay until the next change of the same
 * field, so a transaction retried after its answer was kept still finds what it was made on.
 */
export async function settleFieldChanges(
  database: CommonPowerSyncDatabase,
  settled: {
    operation: string
    status: SettledStatus
    revisions?: Record<string, number> | undefined
  }[],
) {
  await database.writeTransaction(async (tx) => {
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
  })
}
