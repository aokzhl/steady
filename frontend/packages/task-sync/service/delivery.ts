import type { TaskDelivery, TaskOccurrence } from '../model/task-schema.ts'
import { tableSpec, type StoredValue } from '../model/task-tables.ts'
import { stillUnaccepted, type Unaccepted } from './unaccepted-changes.ts'

/**
 * Listed occurrences with what their delivery state is made of: the queue, the applied changes
 * whose checkpoint has not arrived and the kept changes Focus did not accept of the occurrence
 * and its task. A refused creation has no synced rows after the next checkpoint, so it comes
 * from its kept copy alone. `where` and `order` work on the items `i`.
 */
export const listQuery = (where: string, order: string) => `WITH items AS (
    SELECT o.id, o.task_id, t.title, t.created_at, o.scheduled_on, o.planned_time, o.completed,
      o.completed_at, o.schedule_revision, o.completed_revision, t.title_revision
    FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
    UNION ALL
    SELECT u.row_id, json_extract(u.local_values, '$.task_id'),
      COALESCE(t.title, json_extract(k.local_values, '$.title')),
      COALESCE(t.created_at, json_extract(k.local_values, '$.created_at')),
      json_extract(u.local_values, '$.scheduled_on'), json_extract(u.local_values, '$.planned_time'),
      json_extract(u.local_values, '$.completed'), json_extract(u.local_values, '$.completed_at'),
      NULL, NULL, t.title_revision
    FROM unaccepted_changes u
    LEFT JOIN tasks t ON t.id = json_extract(u.local_values, '$.task_id')
    LEFT JOIN unaccepted_changes k ON k.row_table = 'tasks' AND k.field_group IS NULL
      AND k.row_id = json_extract(u.local_values, '$.task_id')
    WHERE u.row_table = 'task_occurrences' AND u.field_group IS NULL
      AND NOT EXISTS (SELECT 1 FROM task_occurrences o WHERE o.id = u.row_id)
  )
  SELECT i.*,
    EXISTS (SELECT 1 FROM ps_crud c WHERE json_extract(c.data, '$.id') IN (i.id, i.task_id))
      AS queued,
    (SELECT json_group_array(json_object('row', f.row_id, 'group', f.field,
        'revision', f.revision))
      FROM field_changes f WHERE f.row_id IN (i.id, i.task_id) AND f.status = 'applied')
      AS applied,
    (SELECT json_group_array(json_object('row_table', u.row_table, 'row_id', u.row_id,
        'field_group', u.field_group, 'reason', u.reason, 'local_values', u.local_values,
        'confirmed_values', u.confirmed_values, 'confirmed_revision', u.confirmed_revision))
      FROM unaccepted_changes u WHERE u.row_id IN (i.id, i.task_id)) AS unaccepted
  FROM items i
  WHERE ${where}
  ORDER BY ${order}`

/** An item with a kept change: what it shows may differ from its synced row. */
export const keptChange =
  'EXISTS (SELECT 1 FROM unaccepted_changes u WHERE u.row_id IN (i.id, i.task_id))'

/** Whether `listQuery` has any item, a refused creation included. */
export const anyTask = `SELECT EXISTS (SELECT 1 FROM task_occurrences)
    OR EXISTS (SELECT 1 FROM unaccepted_changes u
      WHERE u.row_table = 'task_occurrences' AND u.field_group IS NULL) AS present`

export type DayRow = {
  id: string
  task_id: string
  title: string
  created_at: string | null
  scheduled_on: string | null
  planned_time: number | null
  completed: number
  completed_at: string | null
  schedule_revision: number | null
  completed_revision: number | null
  title_revision: number | null
  queued: number
  applied: string
  unaccepted: string
}

type Values = Record<string, StoredValue>

/** Which delivery wins when several changes of an item wait for a choice. */
const precedence = (delivery: TaskDelivery) =>
  delivery.state === 'rejected'
    ? 0
    : delivery.state === 'conflict' && 'confirmed' in delivery
      ? 1
      : 2

/** One listed occurrence; `signInRequired` reports that the last upload found no session. */
export function toOccurrence(row: DayRow, signInRequired: boolean): TaskOccurrence {
  const rows: Record<string, Values> = {
    tasks: { title: row.title, title_revision: row.title_revision },
    task_occurrences: {
      task_id: row.task_id,
      scheduled_on: row.scheduled_on,
      planned_time: row.planned_time,
      completed: row.completed,
      completed_at: row.completed_at,
      schedule_revision: row.schedule_revision,
      completed_revision: row.completed_revision,
    },
  }
  // A created occurrence has no revision until a checkpoint brings the one Focus gave it.
  const synced = row.completed_revision !== null
  const shown: Record<string, Values> = {
    tasks: { ...rows.tasks },
    task_occurrences: { ...rows.task_occurrences },
  }
  const waiting: TaskDelivery[] = []
  for (const change of JSON.parse(row.unaccepted) as Unaccepted[]) {
    const own = rows[change.row_table] ?? null
    const local = stillUnaccepted(change, own)
    if (!local) continue
    Object.assign(shown[change.row_table] ?? {}, local)
    if (change.reason !== 'conflict')
      waiting.push(
        change.field_group === 'schedule'
          ? { state: 'rejected', reason: change.reason, group: 'schedule' }
          : { state: 'rejected', reason: change.reason },
      )
    else if (change.field_group === 'completed')
      waiting.push({ state: 'conflict', confirmed: confirmedCompletion(change, own) })
    else if (change.field_group === 'schedule')
      waiting.push({ state: 'conflict', group: 'schedule' })
  }
  const occurrence = shown.task_occurrences!
  const item = {
    id: row.id,
    taskId: row.task_id,
    title: String(shown.tasks!.title ?? ''),
    completed: occurrence.completed === 1,
    scheduledOn: (occurrence.scheduled_on as string | null) ?? null,
    plannedTime: (occurrence.planned_time as number | null) ?? null,
    completedAt: (occurrence.completed_at as string | null) ?? null,
  }
  const [unaccepted] = waiting.sort((a, b) => precedence(a) - precedence(b))
  if (unaccepted) return { ...item, delivery: unaccepted }
  // An applied change is newer than the synced row until the checkpoint that includes it.
  const applied = (
    JSON.parse(row.applied) as { row: string; group: string; revision: number }[]
  ).some(({ row: id, group, revision }) => {
    const table = id === row.id ? 'task_occurrences' : 'tasks'
    const column = tableSpec(table).groups[group]?.revision
    return column !== undefined && revision > Number(rows[table]![column] ?? 0)
  })
  const pending = row.queued === 1 || !synced || applied
  const delivery: TaskDelivery = !pending
    ? { state: 'confirmed' }
    : signInRequired
      ? { state: 'signInRequired' }
      : { state: 'pending' }
  return { ...item, delivery }
}

/** The completion Focus holds now: the synced one once it is newer than the conflict. */
function confirmedCompletion(change: Unaccepted, synced: Values | null) {
  const revision = Number(synced?.completed_revision ?? 0)
  if (synced && revision >= (change.confirmed_revision ?? 0)) return synced.completed === 1
  return (JSON.parse(change.confirmed_values ?? '{}') as Values).completed === 1
}
