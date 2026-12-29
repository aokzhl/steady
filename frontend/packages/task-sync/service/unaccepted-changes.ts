import {
  UpdateType,
  type CommonPowerSyncDatabase,
  type CrudEntry,
  type Transaction,
} from '@powersync/common'

import type { RefusalReason } from '../model/task-schema.ts'
import {
  changesGroup,
  groupsOf,
  tableSpec,
  toStored,
  type StoredValue,
  type SyncedGroup,
  type SyncedTableSpec,
} from '../model/task-tables.ts'
import { waitsForAnswer } from './field-changes.ts'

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

/** Whether Focus refused the creation of the task, so only this device has it. */
export async function isRefusedTask(database: Pick<Transaction, 'getOptional'>, task: string) {
  const id = recordId('tasks', task, null)
  return (
    (await database.getOptional('SELECT id FROM unaccepted_changes WHERE id = ?', [id])) !== null
  )
}

/** Adds `values` to the local side of the kept change `id`. */
async function addLocal(tx: Transaction, id: string, local: string, values: Values) {
  await tx.execute('UPDATE unaccepted_changes SET local_values = ? WHERE id = ?', [
    JSON.stringify({ ...(JSON.parse(local) as Values), ...values }),
    id,
  ])
}

/**
 * Adds the values of a later change of the same group to the local side of a kept one. A conflict
 * is from then on with what Focus holds now (`synced` is the row), and ends if that is the same.
 */
export async function joinUnaccepted(
  tx: Transaction,
  kept: Unaccepted,
  synced: Values,
  values: Values,
) {
  await addLocal(tx, kept.id, kept.local_values, values)
  const group = tableSpec(kept.row_table).groups[kept.field_group ?? '']
  if (kept.reason !== 'conflict' || !group) return
  await tx.execute(
    'UPDATE unaccepted_changes SET confirmed_values = ?, confirmed_revision = ? WHERE id = ?',
    [
      JSON.stringify(pick(heldByFocus(kept, group, synced), group.columns)),
      Math.max(revisionIn(synced, group), kept.confirmed_revision ?? 0),
      kept.id,
    ],
  )
  await dropSettled(tx)
}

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
  // The creation of a day of a series is a change of the day (Focus, `computed`), so it can conflict.
  const changed =
    answer.status === 'conflict' ? Object.keys(answer.revisions) : groupsOf(spec, Object.keys(sent))
  if (entry.op === UpdateType.PUT && answer.status !== 'conflict') {
    if (answer.status !== 'rejected') return
    // A link has nothing the user typed: refused, as with a label deleted on another device, it
    // goes away, and so does a day of a series, or of a subtask of it, whose creation was undone on
    // another device. Only a task that stays on this device keeps them.
    const task = String(local.task_id)
    const nothingTyped =
      entry.table === 'task_labels' ||
      ((local.period ?? local.parent_occurrence_id) != null && answer.reason === 'refused')
    if (nothingTyped && !(await find(tx, recordId('tasks', task, null)))) return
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
  for (const group of changed) {
    if (spec.groups[group]!.yields) continue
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

const revisionIn = (synced: Values | null, group: SyncedGroup) =>
  Number(synced?.[group.revision] ?? 0)

const confirmedBy = (change: Unaccepted) => JSON.parse(change.confirmed_values ?? '{}') as Values

/**
 * The values of `group` Focus holds, as far as this device knows, for a change it keeps after a
 * conflict. A synced row newer than the conflict came with a checkpoint. At the revision of the
 * conflict the row may still hold the local write, but Focus answered with its values.
 */
export function heldByFocus(change: Unaccepted, group: SyncedGroup, synced: Values | null): Values {
  if (synced && revisionIn(synced, group) > (change.confirmed_revision ?? 0)) return synced
  return { ...synced, ...confirmedBy(change) }
}

/**
 * The local values a kept change shows, or null when it no longer matters: Focus holds the values
 * this device kept after a conflict, or held them when they were kept, and what it has now came
 * after. `synced` is the row as the last checkpoint or local write left it.
 */
export function stillUnaccepted(change: Unaccepted, synced: Values | null): Values | null {
  const local = JSON.parse(change.local_values) as Values
  if (change.reason !== 'conflict' || !change.field_group) return local
  const group = tableSpec(change.row_table).groups[change.field_group]
  if (!group) return local
  const differs = [{ ...synced, ...confirmedBy(change) }, heldByFocus(change, group, synced)].every(
    (held) => changesGroup(group, held, local),
  )
  return differs ? local : null
}

/**
 * Forgets the refused creations of rows that Focus has all the same: another device applied the same Proposal of
 * the Assistant, so the same rows came from there with values of its own. A row this device wrote itself has no
 * revisions, and it goes away with the next checkpoint.
 */
async function dropMadeElsewhere(tx: Transaction) {
  const refused = await tx.getAll<Unaccepted>(
    'SELECT * FROM unaccepted_changes WHERE field_group IS NULL',
  )
  for (const { id, row_table: table, row_id: rowId } of refused) {
    const [group] = Object.values(tableSpec(table).groups)
    if (!group) continue
    const row = await tx.getOptional<Values>(`SELECT * FROM ${table} WHERE id = ?`, [rowId])
    if (row && row[group.revision] !== null)
      await tx.execute('DELETE FROM unaccepted_changes WHERE id = ?', [id])
  }
}

/**
 * Forgets the conflicts that no longer matter, so a later change on another device does not revive
 * them. Until the synced row shows the same values at the revision of the conflict, its record
 * stays: the next change here takes the revision from it.
 */
export async function dropSettled(tx: Transaction) {
  const conflicts = await tx.getAll<Unaccepted>(
    "SELECT * FROM unaccepted_changes WHERE reason = 'conflict' AND field_group IS NOT NULL",
  )
  for (const change of conflicts) {
    const group = tableSpec(change.row_table).groups[change.field_group!]
    const synced = await tx.getOptional<Values>(`SELECT * FROM ${change.row_table} WHERE id = ?`, [
      change.row_id,
    ])
    if (!group || !synced || stillUnaccepted(change, synced)) continue
    const newer = revisionIn(synced, group) - (change.confirmed_revision ?? 0)
    const local = JSON.parse(change.local_values) as Values
    if (newer < 0 || (newer === 0 && changesGroup(group, synced, local))) continue
    // Changes queued on top of the conflicting one still join its record.
    if (await waitsForAnswer(tx, change.row_id, change.field_group!)) continue
    await tx.execute('DELETE FROM unaccepted_changes WHERE id = ?', [change.id])
  }
}

/** `dropSettled` for a checkpoint, and the refused creations it settles; without either it only reads. */
export async function dropSettledIn(database: CommonPowerSyncDatabase) {
  const kept = await database.getOptional(
    `SELECT id FROM unaccepted_changes WHERE reason = 'conflict' OR field_group IS NULL LIMIT 1`,
  )
  if (!kept) return
  await database.writeTransaction(async (tx) => {
    await dropSettled(tx)
    await dropMadeElsewhere(tx)
  })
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
