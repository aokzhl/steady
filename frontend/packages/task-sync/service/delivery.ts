import { awaitsChoice } from '../model/delivery-note.ts'
import { readPriority } from '../model/task-priority.ts'
import type { TaskDelivery, TaskDetails } from '../model/task-schema.ts'
import { tableSpec, type StoredValue } from '../model/task-tables.ts'
import type { ItemFields } from './task-space.ts'
import { stillUnaccepted, type Unaccepted } from './unaccepted-changes.ts'

const keptNote = `IIF(EXISTS (SELECT 1 FROM unaccepted_changes n WHERE n.row_table = 'tasks'
        AND n.row_id = t.id AND n.field_group = 'note'), t.note, NULL) AS note`

/**
 * Listed occurrences with what their delivery state is made of: the queue, the changes
 * that wait for an answer of Focus or for the checkpoint with them, and the kept changes Focus
 * did not accept, all of the occurrence and its task. A refused creation has no synced rows after the next checkpoint, so it comes
 * from its kept copy alone. `where` and `order` work on the items `i`. A list has the note only of a
 * task that keeps a change of it: whether that still conflicts depends on what Focus holds.
 */
export const listQuery = (where: string, order: string, fields?: ItemFields) => `WITH items AS (
    SELECT o.id, o.task_id, t.title, t.priority,
      ${fields?.note ? 't.note' : keptNote}, t.note_revision, t.created_at, t.deleted_at, o.scheduled_on,
      o.planned_time, o.completed, o.completed_at, o.schedule_revision, o.completed_revision,
      t.title_revision, t.priority_revision, t.deleted_revision
    FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
    UNION ALL
    SELECT u.row_id, json_extract(u.local_values, '$.task_id'),
      COALESCE(t.title, json_extract(k.local_values, '$.title')),
      IIF(t.id IS NULL, json_extract(k.local_values, '$.priority'), t.priority),
      ${fields?.note ? "IIF(t.id IS NULL, json_extract(k.local_values, '$.note'), t.note)" : keptNote},
      t.note_revision,
      COALESCE(t.created_at, json_extract(k.local_values, '$.created_at')), t.deleted_at,
      json_extract(u.local_values, '$.scheduled_on'), json_extract(u.local_values, '$.planned_time'),
      json_extract(u.local_values, '$.completed'), json_extract(u.local_values, '$.completed_at'),
      NULL, NULL, t.title_revision, t.priority_revision, t.deleted_revision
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
        'status', f.status, 'revision', f.revision))
      FROM field_changes f WHERE f.row_id IN (i.id, i.task_id)
        AND f.status IN ('pending', 'applied')) AS changes,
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

/**
 * Whether `listQuery` has any item that is not deleted on this device, a refused creation
 * included.
 */
export const anyTask = `SELECT EXISTS (SELECT 1 FROM task_occurrences o
      JOIN tasks t ON t.id = o.task_id
      LEFT JOIN unaccepted_changes d ON d.row_table = 'tasks' AND d.row_id = t.id
        AND d.field_group = 'deleted'
      WHERE IIF(d.id IS NULL, t.deleted_at, json_extract(d.local_values, '$.deleted_at')) IS NULL)
    OR EXISTS (SELECT 1 FROM unaccepted_changes u
      WHERE u.row_table = 'task_occurrences' AND u.field_group IS NULL) AS present`

export type DayRow = {
  id: string
  task_id: string
  title: string
  priority: string | null
  /** Always in the details; see `listQuery`. */
  note: string | null
  note_revision: number | null
  created_at: string | null
  deleted_at: string | null
  scheduled_on: string | null
  planned_time: number | null
  completed: number
  completed_at: string | null
  schedule_revision: number | null
  completed_revision: number | null
  title_revision: number | null
  priority_revision: number | null
  deleted_revision: number | null
  queued: number
  changes: string
  unaccepted: string
}

type Values = Record<string, StoredValue>

/** The fields of `TaskDetails.deliveries`, each a group of one synced table. */
const fields = [
  ['tasks', 'title'],
  ['tasks', 'priority'],
  ['tasks', 'note'],
  ['tasks', 'deleted'],
  ['task_occurrences', 'schedule'],
  ['task_occurrences', 'completed'],
] as const

type Field = (typeof fields)[number][1]

/**
 * The revision of a group in a synced row. Focus creates a row at revision 1; a local one has none
 * until it syncs.
 */
export const revisionOf = (stored: StoredValue | undefined) => Number(stored ?? 1)

/** 1 for a refused creation, 0 for a change of one group. */
const creation = (change: Unaccepted) => (change.field_group === null ? 1 : 0)

/** Which delivery an item shows when several of its changes were not accepted. */
function precedence(delivery: TaskDelivery) {
  // What keeps the completion from being changed goes first, see `awaitsChoice`.
  const locks = awaitsChoice(delivery)
  if (delivery.state === 'rejected') return locks ? 0 : 2
  return locks ? 1 : 3
}

/** One listed occurrence; `signInRequired` reports that the last upload found no session. */
export function toDetails(row: DayRow, signInRequired: boolean): TaskDetails {
  const rows: Record<string, Values> = {
    tasks: {
      title: row.title,
      priority: row.priority,
      note: row.note,
      deleted_at: row.deleted_at,
      title_revision: row.title_revision,
      priority_revision: row.priority_revision,
      note_revision: row.note_revision,
      deleted_revision: row.deleted_revision,
    },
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
  const shown: Record<string, Values> = {
    tasks: { ...rows.tasks },
    task_occurrences: { ...rows.task_occurrences },
  }
  /** The changes Focus did not accept, by field; a refused creation is every field of its row. */
  const unaccepted = new Map<Field, TaskDelivery>()
  const kept = JSON.parse(row.unaccepted) as Unaccepted[]
  // A refused creation goes last: its fields cannot be changed, whatever else they keep.
  for (const change of kept.sort((a, b) => creation(a) - creation(b))) {
    const own = rows[change.row_table] ?? null
    const local = stillUnaccepted(change, own)
    if (!local) continue
    Object.assign(shown[change.row_table] ?? {}, local)
    for (const [table, field] of fields)
      if (table === change.row_table && (change.field_group ?? field) === field)
        unaccepted.set(field, unacceptedDelivery(change, field, own))
  }
  // A created occurrence has no revision until a checkpoint brings the one Focus gave it.
  const synced = row.completed_revision !== null
  const waiting: TaskDelivery = {
    state: signInRequired ? 'signInRequired' : 'pending',
  }
  const changes = JSON.parse(row.changes) as {
    row: string
    group: string
    status: string
    revision: number | null
  }[]
  const deliveryOf = (table: 'tasks' | 'task_occurrences', field: Field): TaskDelivery => {
    const kept = unaccepted.get(field)
    if (kept) return kept
    const id = table === 'tasks' ? row.task_id : row.id
    const revision = Number(rows[table]![tableSpec(table).groups[field]!.revision] ?? 0)
    // An applied change is newer than the synced row until the checkpoint that includes it.
    const changed = changes.some(
      (change) =>
        change.row === id &&
        change.group === field &&
        (change.status === 'pending' || Number(change.revision) > revision),
    )
    return !synced || changed ? waiting : { state: 'confirmed' }
  }
  const deliveries = Object.fromEntries(
    fields.map(([table, field]) => [field, deliveryOf(table, field)]),
  ) as TaskDetails['deliveries']
  const [refusal] = [...unaccepted.values()].sort((a, b) => precedence(a) - precedence(b))
  const pending = row.queued === 1 || Object.values(deliveries).includes(waiting)
  const { tasks: task, task_occurrences: occurrence } = shown as Record<
    'tasks' | 'task_occurrences',
    Values
  >
  return {
    id: row.id,
    taskId: row.task_id,
    title: String(task.title ?? ''),
    priority: readPriority(task.priority),
    note: (task.note as string | null) ?? null,
    completed: occurrence.completed === 1,
    scheduledOn: (occurrence.scheduled_on as string | null) ?? null,
    plannedTime: (occurrence.planned_time as number | null) ?? null,
    completedAt: (occurrence.completed_at as string | null) ?? null,
    deletedAt: (task.deleted_at as string | null) ?? null,
    delivery: refusal ?? (pending ? waiting : { state: 'confirmed' }),
    deliveries,
    revisions: {
      title: revisionOf(row.title_revision),
      schedule: revisionOf(row.schedule_revision),
      note: revisionOf(row.note_revision),
    },
  }
}

/** How a kept change of `field` reads; `synced` is its row as the last checkpoint left it. */
function unacceptedDelivery(change: Unaccepted, field: Field, synced: Values | null): TaskDelivery {
  if (change.reason === 'conflict') {
    if (field === 'completed')
      return { state: 'conflict', confirmed: confirmedOf(change, synced, field).completed === 1 }
    if (field === 'deleted') {
      const { deleted_at: moment } = confirmedOf(change, synced, field)
      return { state: 'conflict', group: field, deleted: (moment ?? null) !== null }
    }
    return { state: 'conflict', group: field }
  }
  return change.field_group === null || field === 'completed'
    ? { state: 'rejected', reason: change.reason }
    : { state: 'rejected', reason: change.reason, group: field }
}

/** The values Focus holds now: the synced ones once they are newer than the conflict. */
function confirmedOf(change: Unaccepted, synced: Values | null, field: Field): Values {
  const revision = Number(synced?.[tableSpec(change.row_table).groups[field]!.revision] ?? 0)
  if (synced && revision >= (change.confirmed_revision ?? 0)) return synced
  return JSON.parse(change.confirmed_values ?? '{}') as Values
}
