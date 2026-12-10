import type { RefusalReason, TaskDelivery, TaskOccurrence } from '../model/task-schema.ts'

/**
 * The day's occurrences with what their delivery state is made of. A refused creation has no
 * synced rows after the next checkpoint, so it comes from `unaccepted_changes` alone.
 */
export const dayQuery = `SELECT o.id, o.task_id, t.title, o.completed, o.completed_revision,
    EXISTS (SELECT 1 FROM ps_crud c WHERE json_extract(c.data, '$.id') IN (o.id, o.task_id))
      AS queued,
    (SELECT MAX(f.revision) FROM field_changes f
      WHERE f.row_id = o.id AND f.field = 'completed' AND f.status = 'applied') AS applied,
    u.completed AS kept, u.reason, u.confirmed, u.confirmed_revision
  FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
  LEFT JOIN unaccepted_changes u ON u.id = o.id
  WHERE o.scheduled_on = ?
  UNION ALL
  SELECT u.id, u.task_id, u.title, u.completed, NULL, 0, NULL,
    u.completed, u.reason, u.confirmed, u.confirmed_revision
  FROM unaccepted_changes u
  WHERE u.scheduled_on = ? AND u.title IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM task_occurrences o WHERE o.id = u.id)
  ORDER BY 3, 1`

export type DayRow = {
  id: string
  task_id: string
  title: string
  completed: number
  completed_revision: number | null
  queued: number
  applied: number | null
} & Partial<Unaccepted>

/** A change of an occurrence that Focus did not accept, as `unaccepted_changes` keeps it. */
export type Unaccepted = {
  kept: number | null
  reason: RefusalReason | 'conflict' | null
  confirmed: number | null
  confirmed_revision: number | null
}

/**
 * The state of a change Focus did not accept, or null when it no longer matters: the
 * completion Focus holds now equals the one this device kept after a conflict.
 * `synced` is the occurrence as the last checkpoint or local write left it.
 */
export function unacceptedState(
  change: Unaccepted,
  synced: { completed: number; completed_revision: number | null },
): { completed: boolean; delivery: TaskDelivery } | null {
  const { kept, reason } = change
  if (!reason || kept === null) return null
  const completed = kept === 1
  if (reason !== 'conflict') return { completed, delivery: { state: 'rejected', reason } }
  // Until a checkpoint at least as new as the conflict arrives, the synced row still holds
  // the local write; afterwards it holds what Focus has, which may have changed again since.
  const current =
    (synced.completed_revision ?? 0) >= (change.confirmed_revision ?? 0)
      ? synced.completed
      : change.confirmed
  const confirmed = current === 1
  return confirmed === completed ? null : { completed, delivery: { state: 'conflict', confirmed } }
}

/** One listed occurrence; `signInRequired` reports that the last upload found no session. */
export function toOccurrence(row: DayRow, signInRequired: boolean): TaskOccurrence {
  const task = { id: row.id, taskId: row.task_id, title: row.title }
  const unaccepted =
    row.reason != null
      ? unacceptedState(
          {
            kept: row.kept ?? null,
            reason: row.reason,
            confirmed: row.confirmed ?? null,
            confirmed_revision: row.confirmed_revision ?? null,
          },
          row,
        )
      : null
  if (unaccepted) return { ...task, ...unaccepted }
  // A created occurrence has no revision until a checkpoint brings the one Focus gave it, and
  // an applied change is newer than the synced row until the checkpoint that includes it.
  const pending =
    row.queued === 1 ||
    row.completed_revision === null ||
    (row.applied ?? 0) > row.completed_revision
  const delivery: TaskDelivery = !pending
    ? { state: 'confirmed' }
    : signInRequired
      ? { state: 'signInRequired' }
      : { state: 'pending' }
  return { ...task, completed: row.completed === 1, delivery }
}
