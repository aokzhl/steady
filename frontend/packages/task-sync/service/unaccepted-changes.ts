import { UpdateType, type CrudEntry, type Transaction } from '@powersync/common'

import type { RefusalReason } from '../model/task-schema.ts'
import {
  changesGroup,
  groupsOf,
  tableSpec,
  toStored,
  type StoredValue,
  type SyncedTableSpec,
} from '../model/task-tables.ts'

type Values = Record<string, StoredValue>

/** How Focus finally answered a queued change it did not apply. */
export type Unapplied =
  | { status: 'rejected'; reason: RefusalReason }
  | { status: 'conflict'; confirmed: Record<string, unknown>; revisions: Record<string, number> }
  /** Not sent: it was made on top of a change that Focus did not apply. */
  | { status: 'skipped' }

/** A change Focus did not accept, as `unaccepted_changes` keeps it. */
export type Unaccepted = {
  id: string
  row_table: string
  row_id: string
  /** The group of a refused or conflicting change; null for a refused creation. */
  field_group: string | null
  reason: RefusalReason | 'conflict'
  local_values: string
  confirmed_values: string | null
  confirmed_revision: number | null
}

const recordId = (table: string, row: string, group: string | null) =>
  `${table}/${row}/${group ?? '*'}`

/** The values of `entry` as SQLite stores them, limited to the columns of the registry. */
function storedValues(spec: SyncedTableSpec, data: Record<string, unknown>): Values {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([name]) => name in spec.columns)
      .map(([name, value]) => [name, toStored(spec.columns[name], value)]),
  )
}

function pick(values: Values, columns: readonly string[]): Values {
  return Object.fromEntries(columns.map((column) => [column, values[column] ?? null]))
}

async function find(tx: Transaction, id: string) {
  return tx.getOptional<{ local_values: string }>(
    'SELECT local_values FROM unaccepted_changes WHERE id = ?',
    [id],
  )
}

/** Adds `values` to the local side of the kept change `id`. */
async function addLocal(tx: Transaction, id: string, local: string, values: Values) {
  await tx.execute('UPDATE unaccepted_changes SET local_values = ? WHERE id = ?', [
    JSON.stringify({ ...(JSON.parse(local) as Values), ...values }),
    id,
  ])
}

/** Adds the values of a later change of the same group to the local side of a kept one. */
export const joinUnaccepted = (tx: Transaction, kept: Unaccepted, values: Values) =>
  addLocal(tx, kept.id, kept.local_values, values)

/**
 * Keeps the local values of a change and why Focus did not accept it in `unaccepted_changes`,
 * inside the transaction that completes the queue entry. The next checkpoint replaces the
 * synced row with what Focus holds; this record keeps the local side.
 */
export async function keepUnaccepted(tx: Transaction, entry: CrudEntry, answer: Unapplied) {
  const spec = tableSpec(entry.table)
  const sent = storedValues(spec, entry.opData ?? {})
  // A refused creation stays refused; later changes of its row only change the kept copy.
  const created = await find(tx, recordId(entry.table, entry.id, null))
  if (created)
    return addLocal(tx, recordId(entry.table, entry.id, null), created.local_values, sent)
  // The row as this device has it now: the synced row still holds the local writes.
  const row = await tx.getOptional<Values>(`SELECT * FROM ${entry.table} WHERE id = ?`, [entry.id])
  // No checkpoint comes before the queue is empty, so the user has removed the row since: its
  // creation was undone, and nothing of it is kept.
  if (!row) return
  const local = { ...storedValues(spec, row), ...sent }
  if (entry.op === UpdateType.PUT) {
    if (answer.status !== 'rejected') return
    await tx.execute(
      `INSERT INTO unaccepted_changes (id, row_table, row_id, reason, local_values)
       VALUES (?, ?, ?, ?, ?)`,
      [
        recordId(entry.table, entry.id, null),
        entry.table,
        entry.id,
        answer.reason,
        JSON.stringify(local),
      ],
    )
    return
  }
  for (const group of groupsOf(spec, Object.keys(sent))) {
    const id = recordId(entry.table, entry.id, group)
    const columns = spec.groups[group]!.columns
    const kept = await find(tx, id)
    // Changes made on top of an unaccepted one are its local variant (ADR-0012).
    if (kept || answer.status === 'skipped') {
      if (kept)
        await addLocal(
          tx,
          id,
          kept.local_values,
          pick(
            sent,
            columns.filter((c) => c in sent),
          ),
        )
      continue
    }
    const conflict = answer.status === 'conflict'
    await tx.execute(
      `INSERT INTO unaccepted_changes
         (id, row_table, row_id, field_group, reason, local_values, confirmed_values,
          confirmed_revision)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        entry.table,
        entry.id,
        group,
        conflict ? 'conflict' : answer.reason,
        JSON.stringify(pick(local, columns)),
        conflict ? JSON.stringify(storedValues(spec, answer.confirmed)) : null,
        conflict ? (answer.revisions[group] ?? null) : null,
      ],
    )
  }
}

/**
 * The local values a kept change shows, or null when it no longer matters: Focus now holds
 * the values this device kept after a conflict. `synced` is the row as the last checkpoint or
 * local write left it.
 */
export function stillUnaccepted(change: Unaccepted, synced: Values | null): Values | null {
  const local = JSON.parse(change.local_values) as Values
  if (change.reason !== 'conflict' || !change.field_group) return local
  const group = tableSpec(change.row_table).groups[change.field_group]
  if (!group) return local
  // Until a checkpoint at least as new as the conflict arrives, the synced row still holds
  // the local write; afterwards it holds what Focus has, which may have changed again since.
  const revision = synced?.[group.revision]
  const confirmed =
    synced && typeof revision === 'number' && revision >= (change.confirmed_revision ?? 0)
      ? synced
      : (JSON.parse(change.confirmed_values ?? '{}') as Values)
  return changesGroup(group, confirmed, local) ? local : null
}

/**
 * Rewrites the kept changes of a file from the version before the registry, which keyed them
 * by the occurrence alone, into records by row and group. Their local value and reason stay.
 */
export async function upgradeUnaccepted(tx: Transaction) {
  const legacy = await tx.getAll<{
    id: string
    task_id: string | null
    title: string | null
    scheduled_on: string | null
    completed: number | null
    reason: RefusalReason | 'conflict'
    confirmed: number | null
    confirmed_revision: number | null
  }>(
    `SELECT id, json_extract(data, '$.task_id') AS task_id, json_extract(data, '$.title') AS title,
       json_extract(data, '$.scheduled_on') AS scheduled_on,
       CAST(json_extract(data, '$.completed') AS INTEGER) AS completed,
       json_extract(data, '$.reason') AS reason,
       CAST(json_extract(data, '$.confirmed') AS INTEGER) AS confirmed,
       CAST(json_extract(data, '$.confirmed_revision') AS INTEGER) AS confirmed_revision
     FROM ps_data_local__unaccepted_changes WHERE json_extract(data, '$.row_table') IS NULL`,
  )
  const insert = (values: (string | number | null)[]) =>
    tx.execute(
      `INSERT OR REPLACE INTO unaccepted_changes
         (id, row_table, row_id, field_group, reason, local_values, confirmed_values,
          confirmed_revision)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      values,
    )
  for (const row of legacy) {
    await tx.execute('DELETE FROM ps_data_local__unaccepted_changes WHERE id = ?', [row.id])
    const table = 'task_occurrences'
    const completed = { completed: row.completed ?? 0 }
    if (row.reason === 'conflict') {
      await insert([
        recordId(table, row.id, 'completed'),
        table,
        row.id,
        'completed',
        'conflict',
        JSON.stringify(completed),
        JSON.stringify({ completed: row.confirmed ?? 0 }),
        row.confirmed_revision,
      ])
    } else if (row.title !== null && row.task_id) {
      // A refused creation kept the task and the day of its occurrence.
      const occurrence = { task_id: row.task_id, scheduled_on: row.scheduled_on, ...completed }
      await insert([
        recordId(table, row.id, null),
        table,
        row.id,
        null,
        row.reason,
        JSON.stringify(occurrence),
        null,
        null,
      ])
      await insert([
        recordId('tasks', row.task_id, null),
        'tasks',
        row.task_id,
        null,
        row.reason,
        JSON.stringify({ title: row.title }),
        null,
        null,
      ])
    } else {
      await insert([
        recordId(table, row.id, 'completed'),
        table,
        row.id,
        'completed',
        row.reason,
        JSON.stringify(completed),
        null,
        null,
      ])
    }
  }
}
