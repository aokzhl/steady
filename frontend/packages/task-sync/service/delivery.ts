import { awaitsChoice } from '../model/delivery-note.ts'
import type { LabelDelivery } from '../model/label.ts'
import { readPlan } from '../model/pomodoro.ts'
import type { Profile } from '../model/profile.ts'
import type { ProjectDelivery } from '../model/project.ts'
import { readProjectColor } from '../model/project-values.ts'
import { placeOf } from '../model/series.ts'
import { readPriority } from '../model/task-priority.ts'
import type { TaskDelivery, TaskDetails } from '../model/task-schema.ts'
import { tableSpec, type StoredValue, type SyncedTableName } from '../model/task-tables.ts'
import type { Catalog, ItemFields, ListedLabel, ListedProject } from './task-space.ts'
import { heldByFocus, stillUnaccepted, type Unaccepted } from './unaccepted-changes.ts'

const keptNote = `IIF(EXISTS (SELECT 1 FROM unaccepted_changes n WHERE n.row_table = 'tasks'
        AND n.row_id = t.id AND n.field_group = 'note'), t.note, NULL) AS note`

/**
 * Listed occurrences with what their delivery state is made of: the queue, the changes
 * that wait for an answer of Focus or for the checkpoint with them, and the kept changes Focus
 * did not accept, all of the occurrence and its task. A refused creation has no synced rows after the next checkpoint, so it comes
 * from its kept copy alone. `where` and `order` work on the items `i`. The queue is
 * read once for all of them: the operations for the labels of a task carry its id, see
 * `ChangeMetadata`. A repeating task is an item of its own (`of_series`), with the id of the task: its days are computed
 * from it. A list has the note only of a
 * task that keeps a change of it: whether that still conflicts depends on what Focus holds.
 */
export const listQuery = (where: string, order: string, fields?: ItemFields) =>
  withDelivery(
    `
    SELECT o.id, 0 AS of_series, o.task_id, o.parent_occurrence_id, o.period, o.source_on, t.recurrence, t.recurrence_revision, t.pomodoro_plan, t.pomodoro_plan_revision, t.title, t.priority,
      ${fields?.note ? 't.note' : keptNote}, t.note_revision, t.project_id, t.created_at, t.deleted_at, o.scheduled_on,
      o.planned_time, o.completed, o.completed_at, o.skipped, o.schedule_revision, o.completed_revision,
      t.title_revision, t.priority_revision, t.project_revision, t.deleted_revision
    FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
    UNION ALL
    SELECT u.row_id, 0, json_extract(u.local_values, '$.task_id'), ${keptParent},
      json_extract(u.local_values, '$.period'), json_extract(u.local_values, '$.source_on'),
      IIF(t.id IS NULL, json_extract(k.local_values, '$.recurrence'), t.recurrence), t.recurrence_revision,
      IIF(t.id IS NULL, json_extract(k.local_values, '$.pomodoro_plan'), t.pomodoro_plan), t.pomodoro_plan_revision,
      COALESCE(t.title, json_extract(k.local_values, '$.title')),
      IIF(t.id IS NULL, json_extract(k.local_values, '$.priority'), t.priority),
      ${fields?.note ? "IIF(t.id IS NULL, json_extract(k.local_values, '$.note'), t.note)" : keptNote},
      t.note_revision,
      IIF(t.id IS NULL, json_extract(k.local_values, '$.project_id'), t.project_id),
      COALESCE(t.created_at, json_extract(k.local_values, '$.created_at')), t.deleted_at,
      json_extract(u.local_values, '$.scheduled_on'), json_extract(u.local_values, '$.planned_time'),
      json_extract(u.local_values, '$.completed'), json_extract(u.local_values, '$.completed_at'),
      json_extract(u.local_values, '$.skipped'), NULL, NULL, t.title_revision, t.priority_revision, t.project_revision, t.deleted_revision
    FROM unaccepted_changes u
    LEFT JOIN tasks t ON t.id = json_extract(u.local_values, '$.task_id')
    LEFT JOIN unaccepted_changes k ON k.row_table = 'tasks' AND k.field_group IS NULL
      AND k.row_id = json_extract(u.local_values, '$.task_id')
    WHERE u.row_table = 'task_occurrences' AND u.field_group IS NULL
      AND NOT EXISTS (SELECT 1 FROM task_occurrences o WHERE o.id = u.row_id)
    UNION ALL
    SELECT t.id, 1, t.id, NULL, NULL, NULL, t.recurrence, t.recurrence_revision, t.pomodoro_plan, t.pomodoro_plan_revision, t.title, t.priority,
      ${fields?.note ? 't.note' : keptNote}, t.note_revision, t.project_id, t.created_at, t.deleted_at, NULL,
      NULL, 0, NULL, NULL, NULL, NULL,
      t.title_revision, t.priority_revision, t.project_revision, t.deleted_revision
    FROM tasks t WHERE t.recurrence > ''
      OR t.id IN (SELECT row_id FROM unaccepted_changes WHERE row_table = 'tasks' AND field_group = 'recurrence')
    UNION ALL
    SELECT k.row_id, 1, k.row_id, NULL, NULL, NULL, json_extract(k.local_values, '$.recurrence'), NULL,
      json_extract(k.local_values, '$.pomodoro_plan'), NULL,
      json_extract(k.local_values, '$.title'), json_extract(k.local_values, '$.priority'),
      ${fields?.note ? "json_extract(k.local_values, '$.note')" : 'NULL'}, NULL, json_extract(k.local_values, '$.project_id'),
      json_extract(k.local_values, '$.created_at'), NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL,
      NULL, NULL, NULL, NULL
    FROM unaccepted_changes k
    WHERE k.row_table = 'tasks' AND k.field_group IS NULL
      AND json_extract(k.local_values, '$.recurrence') > ''
      AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = k.row_id)`,
    where,
    order,
  )

/** See `Listing.subtasks`: also the ones whose creation Focus refused, from their kept copies. */
export const subtasksQuery = (fields?: ItemFields) =>
  withDelivery(
    `
    SELECT t.id, 1 AS of_series, t.id AS task_id, NULL AS parent_occurrence_id, t.parent_id, NULL AS period,
      NULL AS source_on, NULL AS recurrence, t.recurrence_revision, t.pomodoro_plan, t.pomodoro_plan_revision, t.title, t.priority,
      ${fields?.note ? 't.note' : keptNote}, t.note_revision, t.project_id, t.created_at, t.deleted_at,
      NULL AS scheduled_on, NULL AS planned_time, 0 AS completed, NULL AS completed_at, NULL AS skipped,
      NULL AS schedule_revision, NULL AS completed_revision,
      t.title_revision, t.priority_revision, t.project_revision, t.deleted_revision
    FROM tasks t WHERE t.parent_id IN (SELECT id FROM wanted)
    UNION ALL
    SELECT k.row_id, 1, k.row_id, NULL, json_extract(k.local_values, '$.parent_id'), NULL, NULL, NULL, NULL,
      json_extract(k.local_values, '$.pomodoro_plan'), NULL,
      json_extract(k.local_values, '$.title'), NULL,
      ${fields?.note ? "json_extract(k.local_values, '$.note')" : 'NULL'}, NULL, NULL,
      json_extract(k.local_values, '$.created_at'), NULL, NULL, NULL, 0, NULL, NULL, NULL, NULL,
      NULL, NULL, NULL, NULL
    FROM unaccepted_changes k
    WHERE k.row_table = 'tasks' AND k.field_group IS NULL
      AND json_extract(k.local_values, '$.parent_id') IN (SELECT id FROM wanted)
      AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = k.row_id)`,
    '1',
    'i.created_at, i.id',
    'wanted AS MATERIALIZED (SELECT value AS id FROM json_each(?)),',
  )

/** Whether a time tool counted time for the item `i`, an occurrence. */
export const hasResult = 'EXISTS (SELECT 1 FROM time_tool_results r WHERE r.occurrence_id = i.id)'
/** The same with the results Focus refused, which only this device keeps, as `accountResults`. */
const hasOwnResult = `(${hasResult} OR i.id IN (SELECT json_extract(u.local_values, '$.occurrence_id')
      FROM unaccepted_changes u WHERE u.row_table = 'time_tool_results'))`

/** See `Listing.reported`; a title and a project Focus did not accept are the ones this device shows. */
export const reportedTasks = `WITH wanted AS MATERIALIZED (SELECT value AS id FROM json_each(?))
  SELECT t.id, COALESCE((SELECT json_extract(u.local_values, '$.title') FROM unaccepted_changes u
      WHERE u.row_table = 'tasks' AND u.row_id = t.id AND u.field_group = 'title'), t.title) AS title,
    t.parent_id, CASE WHEN p.id IS NULL THEN t.project_id
      ELSE json_extract(p.local_values, '$.project_id') END AS project_id
  FROM tasks t LEFT JOIN unaccepted_changes p
    ON p.row_table = 'tasks' AND p.row_id = t.id AND p.field_group = 'project'
  WHERE t.id IN (SELECT id FROM wanted)
  UNION ALL
  SELECT u.row_id, json_extract(u.local_values, '$.title'), json_extract(u.local_values, '$.parent_id'),
    json_extract(u.local_values, '$.project_id')
  FROM unaccepted_changes u
  WHERE u.row_table = 'tasks' AND u.field_group IS NULL AND u.row_id IN (SELECT id FROM wanted)
    AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = u.row_id)`

/** The `items` a query selects with what their delivery state is made of; `before` are more CTEs. */
const withDelivery = (items: string, where: string, order: string, before = '') => `WITH ${before}
  queue AS MATERIALIZED (
    SELECT json_extract(data, '$.id') AS id, json_extract(data, '$.type') AS type,
      json_extract(json_extract(data, '$.metadata'), '$.task') AS task
    FROM ps_crud
  ), items AS (${items}
  )
  SELECT i.*, ${hasOwnResult} AS worked,
    i.id IN (SELECT id FROM queue) OR i.task_id IN (SELECT id FROM queue)
      OR i.task_id IN (SELECT task FROM queue WHERE task IS NOT NULL) AS queued,
    i.task_id IN (SELECT task FROM queue WHERE type = 'task_labels' AND task IS NOT NULL)
      AS labels_queued,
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

/**
 * The parent of a subtask whose creation Focus refused. Without one it is as a task of its own: the
 * creation of the parent was undone on another device, and what the user typed must not be lost.
 */
const keptParent = `(SELECT p.id FROM
      (SELECT id FROM task_occurrences UNION ALL
       SELECT row_id FROM unaccepted_changes
        WHERE row_table = 'task_occurrences' AND field_group IS NULL) p
      WHERE p.id = json_extract(u.local_values, '$.parent_occurrence_id') LIMIT 1)`

/** See `Listing.hasOpenChildren`: a kept change may tell another completion than the synced row. */
export const hasOpenChildren = `(EXISTS (SELECT 1 FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
      WHERE o.parent_occurrence_id = i.id AND (o.completed = 0 AND t.deleted_at IS NULL
        OR EXISTS (SELECT 1 FROM unaccepted_changes u WHERE u.row_id IN (o.id, o.task_id))))
    OR i.id IN (SELECT json_extract(local_values, '$.parent_occurrence_id') FROM unaccepted_changes
      WHERE row_table = 'task_occurrences' AND field_group IS NULL))`

/** An item with a kept change: what it shows may differ from its synced row. */
export const keptChange =
  'EXISTS (SELECT 1 FROM unaccepted_changes u WHERE u.row_id IN (i.id, i.task_id))'

const notDeleted = `IIF(d.id IS NULL, t.deleted_at,
        json_extract(d.local_values, '$.deleted_at')) IS NULL`

/** See `Listing.differing`. */
export const keptItems = `UNION ALL SELECT row_id FROM unaccepted_changes
      UNION ALL SELECT id FROM task_occurrences
        WHERE task_id IN (SELECT row_id FROM unaccepted_changes)`

/**
 * Whether `listQuery` has any item that is not deleted on this device, a refused creation
 * included.
 */
export const anyTask = `SELECT EXISTS (SELECT 1 FROM task_occurrences o
      JOIN tasks t ON t.id = o.task_id
      LEFT JOIN unaccepted_changes d ON d.row_table = 'tasks' AND d.row_id = t.id
        AND d.field_group = 'deleted'
      WHERE o.parent_occurrence_id IS NULL AND ${notDeleted})
    OR EXISTS (SELECT 1 FROM tasks t
      LEFT JOIN unaccepted_changes d ON d.row_table = 'tasks' AND d.row_id = t.id
        AND d.field_group = 'deleted'
      WHERE t.recurrence > '' AND ${notDeleted})
    OR EXISTS (SELECT 1 FROM unaccepted_changes u WHERE u.field_group IS NULL
      AND (u.row_table = 'task_occurrences'
        OR (u.row_table = 'tasks' AND json_extract(u.local_values, '$.recurrence') > ''))) AS present`

export type DayRow = {
  id: string
  of_series: number
  period: string | null
  source_on: string | null
  recurrence: string | null
  recurrence_revision: number | null
  pomodoro_plan: string | null
  pomodoro_plan_revision: number | null
  task_id: string
  parent_occurrence_id: string | null
  /** Only in `subtasksQuery`. */
  parent_id?: string | null
  title: string
  priority: string | null
  /** Always in the details; see `listQuery`. */
  note: string | null
  note_revision: number | null
  project_id: string | null
  created_at: string | null
  deleted_at: string | null
  scheduled_on: string | null
  planned_time: number | null
  completed: number
  completed_at: string | null
  skipped: number | null
  worked: number
  schedule_revision: number | null
  completed_revision: number | null
  title_revision: number | null
  priority_revision: number | null
  project_revision: number | null
  deleted_revision: number | null
  queued: number
  labels_queued: number
  changes: string
  unaccepted: string
}

type Values = Record<string, StoredValue>

/** The fields of `TaskDetails.deliveries`, each a group of one synced table. */
const fields = [
  ['tasks', 'title'],
  ['tasks', 'priority'],
  ['tasks', 'note'],
  ['tasks', 'project'],
  ['tasks', 'recurrence'],
  ['tasks', 'pomodoro_plan'],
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

/** A change of a group in `changes` of a row: one that waits, or one Focus applied. */
type SentChange = { row: string; group: string; status: string; revision: number | null }

/** Whether a change of `group` waits for Focus or for the checkpoint with it; `stored` is its row. */
function waits(
  changes: SentChange[],
  { table, id, group }: { table: SyncedTableName; id: string; group: string },
  stored: Values,
) {
  const revision = Number(stored[tableSpec(table).groups[group]!.revision] ?? 0)
  // An applied change is newer than the synced row until the checkpoint that includes it.
  return changes.some(
    (change) =>
      change.row === id &&
      change.group === group &&
      (change.status === 'pending' || Number(change.revision) > revision),
  )
}

/**
 * One listed occurrence; `signInRequired` reports that the last upload found no session. Its
 * project and labels come from `catalog`.
 */
export function toDetails(row: DayRow, catalog: Catalog, signInRequired: boolean): TaskDetails {
  const rows: Record<string, Values> = {
    tasks: {
      title: row.title,
      priority: row.priority,
      note: row.note,
      project_id: row.project_id,
      recurrence: row.recurrence,
      pomodoro_plan: row.pomodoro_plan,
      deleted_at: row.deleted_at,
      title_revision: row.title_revision,
      priority_revision: row.priority_revision,
      note_revision: row.note_revision,
      project_revision: row.project_revision,
      recurrence_revision: row.recurrence_revision,
      pomodoro_plan_revision: row.pomodoro_plan_revision,
      deleted_revision: row.deleted_revision,
    },
    task_occurrences: {
      task_id: row.task_id,
      scheduled_on: row.scheduled_on,
      planned_time: row.planned_time,
      completed: row.completed,
      completed_at: row.completed_at,
      skipped: row.skipped,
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
  // A created row has no revision until a checkpoint brings the one Focus gave it. The days of a series
  // that this device computes wait for nothing but their task.
  const taskSynced = (row.title_revision ?? row.completed_revision) !== null
  const synced = row.of_series === 1 ? taskSynced : row.completed_revision !== null
  const waiting: TaskDelivery = {
    state: signInRequired ? 'signInRequired' : 'pending',
  }
  const changes = JSON.parse(row.changes) as SentChange[]
  const deliveryOf = (table: 'tasks' | 'task_occurrences', field: Field): TaskDelivery => {
    const kept = unaccepted.get(field)
    if (kept) return kept
    const id = table === 'tasks' ? row.task_id : row.id
    const changed = waits(changes, { table, id, group: field }, rows[table]!)
    const created = table === 'tasks' ? !taskSynced : !synced
    return created || changed ? waiting : { state: 'confirmed' }
  }
  // Focus refuses the labels of a task it does not have.
  const creationRefused = kept.some(
    ({ row_table: table, field_group: group }) => table === 'tasks' && group === null,
  )
  const deliveries = {
    ...Object.fromEntries(fields.map(([table, field]) => [field, deliveryOf(table, field)])),
    labels: creationRefused
      ? deliveryOf('tasks', 'title')
      : !taskSynced || row.labels_queued === 1
        ? waiting
        : { state: 'confirmed' },
  } as TaskDetails['deliveries']
  const [refusal] = [...unaccepted.values()].sort((a, b) => precedence(a) - precedence(b))
  const pending = row.queued === 1 || Object.values(deliveries).includes(waiting)
  const { tasks: task, task_occurrences: occurrence } = shown as Record<
    'tasks' | 'task_occurrences',
    Values
  >
  const source = { period: row.period, on: row.source_on }
  return placeOf(task.recurrence, source, {
    id: row.id,
    taskId: row.task_id,
    title: String(task.title ?? ''),
    priority: readPriority(task.priority),
    project: catalog.projects.get(String(task.project_id))?.project ?? null,
    labels: catalog.labelsOf(row.task_id),
    note: (task.note as string | null) ?? null,
    pomodoroPlan: readPlan(task.pomodoro_plan),
    parentPlan: null,
    completed: occurrence.completed === 1,
    skipped: occurrence.skipped === 1,
    ...(row.worked === 1 ? { worked: true } : {}),
    scheduledOn: (occurrence.scheduled_on as string | null) ?? null,
    plannedTime: (occurrence.planned_time as number | null) ?? null,
    series: null,
    ended: null,
    completedAt: (occurrence.completed_at as string | null) ?? null,
    deletedAt: (task.deleted_at as string | null) ?? null,
    parent: null,
    children: [],
    delivery: refusal ?? (pending ? waiting : { state: 'confirmed' }),
    deliveries,
    revisions: {
      title: revisionOf(row.title_revision),
      schedule: revisionOf(row.schedule_revision),
      recurrence: revisionOf(row.recurrence_revision),
      note: revisionOf(row.note_revision),
      pomodoroPlan: revisionOf(row.pomodoro_plan_revision),
    },
  })
}

/** How a kept change of `field` reads; `synced` is its row as the last checkpoint left it. */
function unacceptedDelivery(change: Unaccepted, field: Field, synced: Values | null): TaskDelivery {
  if (change.reason === 'conflict') {
    const held = heldByFocus(change, tableSpec(change.row_table).groups[field]!, synced)
    if (field === 'completed') {
      const skipped = held.skipped === 1 ? ({ skipped: true } as const) : {}
      return { state: 'conflict', confirmed: held.completed === 1, ...skipped }
    }
    if (field === 'deleted')
      return { state: 'conflict', group: field, deleted: (held.deleted_at ?? null) !== null }
    return { state: 'conflict', group: field }
  }
  return change.field_group === null || field === 'completed'
    ? { state: 'rejected', reason: change.reason }
    : { state: 'rejected', reason: change.reason, group: field }
}

/**
 * Every row of `table` with its changes, as `listQuery` the occurrences: also one whose creation
 * Focus refused.
 */
function entitiesQuery(table: 'projects' | 'labels' | 'profiles') {
  const { columns, groups } = tableSpec(table)
  const names = Object.keys(columns)
  const revisions = Object.values(groups).map(({ revision }) => revision)
  return `WITH items AS (
    SELECT id, ${[...names, ...revisions].join(', ')} FROM ${table}
    UNION ALL
    SELECT u.row_id, ${names.map((name) => `json_extract(u.local_values, '$.${name}')`).join(', ')},
      ${revisions.map(() => 'NULL').join(', ')}
    FROM unaccepted_changes u
    WHERE u.row_table = '${table}' AND u.field_group IS NULL
      AND NOT EXISTS (SELECT 1 FROM ${table} r WHERE r.id = u.row_id)
  )
  SELECT i.*,
    (SELECT json_group_array(json_object('row', f.row_id, 'group', f.field,
        'status', f.status, 'revision', f.revision))
      FROM field_changes f WHERE f.row_id = i.id AND f.status IN ('pending', 'applied')) AS changes,
    (SELECT json_group_array(json_object('row_table', u.row_table, 'row_id', u.row_id,
        'field_group', u.field_group, 'reason', u.reason, 'local_values', u.local_values,
        'confirmed_values', u.confirmed_values, 'confirmed_revision', u.confirmed_revision))
      FROM unaccepted_changes u WHERE u.row_id = i.id) AS unaccepted
  FROM items i`
}

/** See `Listing.catalog`. A task that Focus refused has its links as kept copies alone. */
export const catalogQueries = {
  projects: entitiesQuery('projects'),
  labels: entitiesQuery('labels'),
  links: `SELECT task_id, label_id FROM task_labels
    UNION SELECT json_extract(local_values, '$.task_id'), json_extract(local_values, '$.label_id')
    FROM unaccepted_changes WHERE row_table = 'task_labels' AND field_group IS NULL`,
}

/** The profile of the account as this device shows it; no row while nobody has given a name. */
export const profileQuery = entitiesQuery('profiles')

export type EntityRow = Values & { id: string; changes: string; unaccepted: string }

/**
 * One row of `catalogQueries.projects` or `.labels`, as this device shows it. `refused` is the change
 * Focus did not accept that is told first, with the row as the last checkpoint left it: a refused
 * creation, then what Focus refused, then what another device changed.
 */
function shownEntity(
  table: 'projects' | 'labels' | 'profiles',
  row: EntityRow,
  signInRequired: boolean,
) {
  const { changes, unaccepted, ...synced } = row
  let shown: Values = synced
  const refusals: Unaccepted[] = []
  for (const change of JSON.parse(unaccepted) as Unaccepted[]) {
    const local = stillUnaccepted(change, synced)
    if (!local) continue
    shown = { ...shown, ...local }
    refusals.push(change)
  }
  const precedence = ({ reason, field_group: group }: Unaccepted) =>
    reason === 'conflict' ? 2 : group === null ? 0 : 1
  const [refused] = refusals.sort((a, b) => precedence(a) - precedence(b))
  const sent = JSON.parse(changes) as SentChange[]
  const groups = Object.entries(tableSpec(table).groups)
  // A created row has no revision until a checkpoint brings the one Focus gave it.
  const pending = groups.some(
    ([group, { revision }]) =>
      synced[revision] === null || waits(sent, { table, id: row.id, group }, synced),
  )
  const waiting = signInRequired ? 'signInRequired' : 'pending'
  const state: 'signInRequired' | 'pending' | 'confirmed' = pending ? waiting : 'confirmed'
  return { shown, synced, refused, state }
}

export function toProfile(row: EntityRow, signInRequired: boolean): Profile {
  const { shown, synced, refused, state } = shownEntity('profiles', row, signInRequired)
  return {
    name: (shown.display_name as string | null) ?? null,
    delivery: !refused
      ? { state }
      : refused.reason === 'conflict'
        ? { state: 'conflict' }
        : { state: 'rejected', reason: refused.reason },
    revision: revisionOf(synced.display_name_revision),
  }
}

/** One project of `catalogQueries.projects`. */
export function toListedProject(row: EntityRow, signInRequired: boolean): ListedProject {
  const { shown, synced, refused, state } = shownEntity('projects', row, signInRequired)
  return {
    project: {
      id: row.id,
      name: String(shown.name ?? ''),
      color: readProjectColor(shown.color),
      archived: shown.archived === 1,
      createdAt: (shown.created_at as string | null) ?? null,
    },
    delivery: refused ? unacceptedProject(refused, synced) : { state },
    revisions: { name: revisionOf(synced.name_revision) },
  }
}

function unacceptedProject(change: Unaccepted, synced: Values): ProjectDelivery {
  const group = change.field_group as 'name' | 'color' | 'archived' | null
  if (change.reason !== 'conflict')
    return { state: 'rejected', reason: change.reason, ...(group ? { group } : {}) }
  if (group !== 'archived') return { state: 'conflict', group: group ?? 'name' }
  const held = heldByFocus(change, tableSpec('projects').groups[group]!, synced)
  return { state: 'conflict', group, archived: held.archived === 1 }
}

/** One label of `catalogQueries.labels`. */
export function toListedLabel(row: EntityRow, signInRequired: boolean): ListedLabel {
  const { shown, synced, refused, state } = shownEntity('labels', row, signInRequired)
  return {
    label: {
      id: row.id,
      name: String(shown.name ?? ''),
      color: readProjectColor(shown.color),
      createdAt: (shown.created_at as string | null) ?? null,
    },
    deleted: (shown.deleted_at ?? null) !== null,
    delivery: refused ? unacceptedLabel(refused) : { state },
    revisions: { name: revisionOf(synced.name_revision) },
  }
}

function unacceptedLabel({ reason, field_group: field }: Unaccepted): LabelDelivery {
  // A deletion Focus did not accept is not kept, see `yields` in the registry.
  const group = field as 'name' | 'color' | null
  if (reason === 'conflict') return { state: 'conflict', group: group ?? 'name' }
  return { state: 'rejected', reason, ...(group ? { group } : {}) }
}
