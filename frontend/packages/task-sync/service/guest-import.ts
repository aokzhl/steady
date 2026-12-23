import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import { labelLinkId } from '../model/derived-id.ts'
import type { GuestImportOffer, GuestImportStatus } from '../model/guest-import.ts'
import { labelNamed } from '../model/label.ts'
import { soundRule } from '../model/recurrence.ts'
import { defaultPlan, isPlan } from '../model/pomodoro.ts'
import {
  tableSpec,
  taskTables,
  type StoredValue,
  type SyncedTableName,
} from '../model/task-tables.ts'
import { accountWriter } from './account-tasks.ts'
import type { TaskSpace } from './task-space.ts'
import { ownPomodoroPlan, resetGeneralPlan, storeGeneralPlan } from './pomodoro-settings.ts'

// The move of what a guest has into an account, by their consent (spec #145). It works with the two open
// files and nothing else, so every client shares it. The guest's copy goes only once the account's is on
// the disk:
//
// 1. the guest's file keeps a mark with the account, and each row that goes gets the account as its owner;
// 2. one transaction of the account's file takes the rows, with their operations for Focus, and the same mark
//    with the ids of what it took;
// 3. the guest's file drops the rows the account has told, and the mark.
//
// Whatever interrupts it, a repeat reads the marks: with the one of the account nothing is taken twice, and
// without it nothing was taken.

type Values = Record<string, StoredValue>
type Row = Values & { id: string }
type Files = { guest: CommonPowerSyncDatabase; account: CommonPowerSyncDatabase }

/** A move the guest agreed to that has not ended; `account` is the one they chose. */
export type GuestImportMark = { id: string; account: string }

/** The synced tables in the order their rows go: what a row refers to is there before it. */
const order = [
  'projects',
  'labels',
  'tasks',
  'task_occurrences',
  'task_labels',
  'time_tool_results',
] as const satisfies readonly SyncedTableName[]

/** The ids of what the account took, by the tables. */
type MovedTable = (typeof order)[number]
type Taken = Record<MovedTable, string[]>

const otherAccount = 'Перенос уже начат в другой аккаунт.'
const notTaken = 'Аккаунт получил не все данные гостя. Они остались в гостевом режиме.'
const notOnDisk = 'Не удалось сохранить перенос на диск.'

/** The moves of this process, one after another: two of them at once would each take the rows. */
let last: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = last.catch(() => {}).then(work)
  last = next.catch(() => {})
  return next
}

const inList = (column: string) => `${column} IN (SELECT value FROM json_each(?))`

/** The move that has not ended; null without one. */
export async function readGuestImport(
  guest: Pick<CommonPowerSyncDatabase, 'getOptional'>,
): Promise<GuestImportMark | null> {
  return guest.getOptional<GuestImportMark>('SELECT id, account FROM guest_imports LIMIT 1')
}

/** The plan the guest would bring: one of their own, while the account has none on this device. */
async function planToMove({ guest, account }: Files) {
  const plan = await ownPomodoroPlan(guest)
  const changed = plan !== null && JSON.stringify(plan) !== JSON.stringify(defaultPlan)
  if (!changed || !isPlan(plan) || (await ownPomodoroPlan(account)) !== null) return null
  return plan
}

/** What of the guest would move into the account; null when they have nothing of their own. */
export async function guestImportOffer(files: Files): Promise<GuestImportOffer | null> {
  const { guest } = files
  const counts = await guest.get<Omit<GuestImportOffer, 'settings'>>(`SELECT
    (SELECT count(*) FROM tasks WHERE parent_id IS NULL AND deleted_at IS NULL) AS tasks,
    (SELECT count(*) FROM tasks WHERE parent_id IS NULL AND deleted_at IS NOT NULL) AS deleted,
    (SELECT count(*) FROM projects) AS projects,
    (SELECT count(*) FROM labels WHERE deleted_at IS NULL) AS labels,
    (SELECT count(*) FROM time_tool_results) AS results`)
  const offer = { ...counts, settings: (await planToMove(files)) !== null }
  return Object.values(offer).some(Boolean) ? offer : null
}

/**
 * The move the guest agreed to into this account and what there is to offer. A move that has begun goes on by
 * itself, without asking again: with `agreed` nothing has reached the account yet, with `taken` it has
 * everything and only the copy of the guest is left. Settle one into another account first.
 */
export async function guestImportStatus(files: Files): Promise<GuestImportStatus> {
  const mark = await readGuestImport(files.guest)
  const isTaken = mark !== null && (await acceptedBy(files.account, mark)) !== null
  return {
    begun: mark && (isTaken ? 'taken' : 'agreed'),
    offer: await guestImportOffer(files),
  }
}

/**
 * Makes everything written to the file so far survive a loss of power, with one more write. PowerSync opens
 * a file so that the last transactions may be lost then, and macOS keeps them in the cache of the drive
 * even after `fsync`: `fullfsync` goes through it. Throws when the file does not take these settings.
 */
async function toDisk(
  database: CommonPowerSyncDatabase,
  command: (tx: Transaction) => Promise<void>,
) {
  const setting = async (name: string) =>
    Number(Object.values(await database.writeLock((tx) => tx.get<Values>('PRAGMA ' + name)))[0])
  const before = await setting('synchronous')
  try {
    await database.writeLock(async (tx) => {
      await tx.execute('PRAGMA synchronous = FULL')
      await tx.execute('PRAGMA fullfsync = ON')
    })
    if ((await setting('synchronous')) !== 2 || (await setting('fullfsync')) !== 1)
      throw new Error(notOnDisk)
    await database.writeTransaction(command)
  } finally {
    await database.writeLock(async (tx) => {
      await tx.execute('PRAGMA synchronous = ' + before)
      await tx.execute('PRAGMA fullfsync = OFF')
    })
  }
}

/** The columns that tell what a row belongs to. */
const references = [
  'project_id',
  'parent_id',
  'task_id',
  'parent_occurrence_id',
  'label_id',
  'occurrence_id',
  'deleted_at',
]
const rowsOf = (
  tx: Pick<Transaction, 'getAll'>,
  table: SyncedTableName,
  owner: string | null,
  whole: boolean,
) => {
  const columns = Object.keys(tableSpec(table).columns)
  const read = whole ? columns : columns.filter((name) => references.includes(name))
  return tx.getAll<Row>(`SELECT ${['id', ...read].join(', ')} FROM ${table} WHERE owner_id IS ?`, [
    owner,
  ])
}

/**
 * The rows that go, of `owner` or of nobody yet with null: all but what belongs to nothing any more, such as a link of a label that is gone, which
 * no screen shows. What a task or a result refers to and is not there is left out of it.
 */
async function rowsToMove(
  tx: Pick<Transaction, 'getAll'>,
  owner: string | null,
  /** All the columns, or only what tells which rows go: many rows take much memory. */
  whole: boolean,
): Promise<Record<MovedTable, Row[]>> {
  const read = (table: SyncedTableName) => rowsOf(tx, table, owner, whole)
  const projects = await read('projects')
  const labels = await read('labels')
  const has = (rows: readonly Row[]) => {
    const ids = new Set(rows.map(({ id }) => id))
    return (id: StoredValue | undefined) => typeof id === 'string' && ids.has(id)
  }
  /** What stands under another row goes after it. */
  const underLast = (rows: readonly Row[], column: string) => [
    ...rows.filter((row) => row[column] === null),
    ...rows.filter((row) => row[column] !== null),
  ]
  const allTasks = await read('tasks')
  const [hasAnyTask, hasProject] = [has(allTasks), has(projects)]
  const tasks = underLast(allTasks, 'parent_id')
    .filter((row) => row.parent_id === null || hasAnyTask(row.parent_id))
    .map((row) => (hasProject(row.project_id) ? row : { ...row, project_id: null }))
  const hasTask = has(tasks)
  const ofTasks = (await read('task_occurrences')).filter((row) => hasTask(row.task_id))
  const hasAnyOccurrence = has(ofTasks)
  const occurrences = underLast(ofTasks, 'parent_occurrence_id').filter(
    (row) => row.parent_occurrence_id === null || hasAnyOccurrence(row.parent_occurrence_id),
  )
  const hasOccurrence = has(occurrences)
  // Focus takes no link to a deleted label.
  const hasLabel = has(labels.filter((row) => row.deleted_at === null))
  const links = (await read('task_labels')).filter(
    (row) => hasTask(row.task_id) && hasLabel(row.label_id),
  )
  const results = (await read('time_tool_results')).map((row) => ({
    ...row,
    task_id: hasTask(row.task_id) ? row.task_id! : null,
    occurrence_id:
      hasTask(row.task_id) && hasOccurrence(row.occurrence_id) ? row.occurrence_id! : null,
  }))
  return {
    projects,
    labels,
    tasks,
    task_occurrences: occurrences,
    task_labels: links,
    time_tool_results: results,
  }
}

/**
 * Step 1: marks the move and what goes with it, before anything is written elsewhere. One that was agreed to
 * and did not reach the account goes on under its mark, with what the guest has now. Gives the mark.
 */
async function claim(guest: CommonPowerSyncDatabase, owner: string, newId: () => string) {
  let mark: GuestImportMark = { id: newId(), account: owner }
  await toDisk(guest, async (tx) => {
    const begun = await readGuestImport(tx)
    if (begun && begun.account !== owner) throw new Error(otherAccount)
    if (begun) mark = begun
    else
      await tx.execute('INSERT INTO guest_imports (id, account) VALUES (?, ?)', [
        mark.id,
        mark.account,
      ])
    for (const table of order)
      await tx.execute(`UPDATE ${table} SET owner_id = NULL WHERE owner_id IS NOT NULL`)
    const rows = await rowsToMove(tx, null, false)
    for (const table of order)
      await tx.execute(`UPDATE ${table} SET owner_id = ? WHERE ${inList('id')}`, [
        mark.account,
        JSON.stringify(rows[table].map(({ id }) => id)),
      ])
  })
  return mark
}

/** The occurrence of a series, or of a subtask, before anything was done with it: every device computes it. */
function computedOf({ task_id, parent_occurrence_id, period, source_on, time_zone }: Row): Values {
  return {
    task_id: task_id!,
    ...(parent_occurrence_id === null ? {} : { parent_occurrence_id: parent_occurrence_id! }),
    ...(period === null ? {} : { period: period!, source_on: source_on! }),
    ...(period === 'day' ? { scheduled_on: source_on! } : {}),
    ...(period === 'week' ? { skipped: 0 } : {}),
    completed: 0,
    ...(time_zone === null ? {} : { time_zone: time_zone! }),
  }
}

/** Step 2: the account takes the rows and tells which, in one transaction. */
async function accept({ guest, account }: Files, mark: GuestImportMark, newId: () => string) {
  // Only what is marked: a row made since stays with the guest.
  const claimed = await guest.readTransaction((tx) => rowsToMove(tx, mark.account, true))
  const plan = await planToMove({ guest, account })
  const writer = accountWriter(newId)
  await account.writeTransaction(async (tx) => {
    if (await tx.getOptional('SELECT id FROM guest_imports WHERE id = ?', [mark.id])) return
    /** The labels of the account by the ones of the guest with the same name, which are not made twice. */
    const same = new Map<string, string>()
    const own = await tx.getAll<{ id: string; name: string }>(
      `SELECT id, name FROM labels WHERE deleted_at IS NULL AND id NOT IN
         (SELECT row_id FROM unaccepted_changes WHERE row_table = 'labels')`,
    )
    for (const row of claimed.labels) {
      const known = row.deleted_at === null ? labelNamed(own, String(row.name)) : null
      if (known && known.id !== row.id) same.set(row.id, known.id)
    }
    const taken = {} as Taken
    for (const table of order) {
      const rows = claimed[table]
      taken[table] = rows.map(({ id }) => id)
      const there = new Set<string>()
      for (const row of rows) {
        if (table === 'labels' && same.has(row.id)) continue
        const label = table === 'task_labels' ? same.get(String(row.label_id)) : undefined
        const moved = label
          ? { ...row, label_id: label, id: labelLinkId(String(row.task_id), label) }
          : row
        there.add(moved.id)
        await take(tx, table, moved)
      }
      const found = await tx.getAll<{ id: string }>(
        `SELECT id FROM ${table} WHERE ${inList('id')}`,
        [JSON.stringify([...there])],
      )
      if (found.length !== there.size) throw new Error(notTaken)
      claimed[table] = []
    }
    if (plan) await storeGeneralPlan(tx, plan)
    // A move before this one has ended for good: the guest's file has the mark of this one.
    await tx.execute('DELETE FROM guest_imports')
    await tx.execute(
      'INSERT INTO guest_imports (id, account, taken, settings) VALUES (?, ?, ?, ?)',
      [mark.id, mark.account, JSON.stringify(taken), plan ? 1 : 0],
    )
  })

  /** Writes a row as a command of the account does, once, however the account got it before. */
  async function take(tx: Transaction, table: SyncedTableName, { id, ...columns }: Row) {
    const known = await tx.getOptional(`SELECT id FROM ${table} WHERE id = ?`, [id])
    if (known) return
    const values = Object.fromEntries(
      Object.entries(columns).filter(([, value]) => value !== null),
    ) as Values
    // One left by an earlier version Focus would refuse.
    if (typeof values.recurrence === 'string') values.recurrence = soundRule(values.recurrence)
    const isComputed =
      table === 'task_occurrences' &&
      (columns.period !== null || columns.parent_occurrence_id !== null)
    if (!isComputed) return writer.insert(tx, table, { id, owner_id: mark.account, ...values })
    // Focus takes such a row as the changes of what every device computes, so each group of it goes as one
    // and the changes made later follow it.
    const computed = { owner_id: mark.account, ...computedOf({ id, ...columns }) }
    const groups = tableSpec(table).groups
    let made = false
    for (const [group, spec] of Object.entries(groups)) {
      const changed = await writer.change(tx, {
        table,
        rowId: id,
        group,
        values: Object.fromEntries(spec.columns.map((name) => [name, columns[name] ?? null])),
        joinUnaccepted: false,
        computed,
      })
      made ||= changed !== null
    }
    if (!made) await writer.insert(tx, table, { id, ...computed })
  }
}

/**
 * Moves what the guest has into the account of `owner`, which the user agreed to, and drops it from the guest.
 * Repeated after any failure, or after the app has ended in the middle, it goes on from where it stopped.
 * `ready` is awaited once the consent is kept and before the account takes anything, see
 * `untilFirstLoad`. Refused while a move into another account has not ended.
 */
export const importGuest = ({
  guest,
  account,
  owner,
  newId,
  ready,
}: Files & {
  owner: string
  newId: () => string
  ready?: () => Promise<void>
}): Promise<void> =>
  inTurn(async () => {
    const begun = await readGuestImport(guest)
    if (begun && begun.account !== owner) throw new Error(otherAccount)
    // What the account has taken already is not claimed anew.
    if (!begun || !(await acceptedBy(account, begun))) {
      const mark = await claim(guest, owner, newId)
      await ready?.()
      await accept({ guest, account }, mark, newId)
    }
    await finish({ guest, account })
  })

const acceptedBy = (account: CommonPowerSyncDatabase, { id }: GuestImportMark) =>
  account.getOptional<{ taken: string; settings: number }>(
    'SELECT taken, settings FROM guest_imports WHERE id = ?',
    [id],
  )

type Interrupted = {
  guest: CommonPowerSyncDatabase
  account: CommonPowerSyncDatabase | null
}

/**
 * Ends a move that was interrupted, before the guest's space or another account opens, or as the user leaves
 * their data with the guest: they must not go on with what the account already has. `account` is the file of
 * `readGuestImport`, null if there is none. What the account has taken goes from the guest, and what it has
 * not stays theirs as if nothing had been asked. A file that cannot be read throws, and the guest's space
 * waits. For the same account `importGuest` goes on instead.
 */
export const finishGuestImport = (files: Interrupted): Promise<void> => inTurn(() => finish(files))

async function finish({ guest, account }: Interrupted): Promise<void> {
  const mark = await readGuestImport(guest)
  if (!mark) return
  const accepted = account && (await acceptedBy(account, mark))
  if (!account || !accepted) {
    await guest.writeTransaction(async (tx) => {
      for (const table of order)
        await tx.execute(`UPDATE ${table} SET owner_id = NULL WHERE owner_id IS NOT NULL`)
      await tx.execute('DELETE FROM guest_imports')
    })
    return
  }
  // The copy of the guest goes only after the one of the account is sure to stay.
  await toDisk(account, async (tx) => {
    await tx.execute('UPDATE guest_imports SET checks = COALESCE(checks, 0) + 1 WHERE id = ?', [
      mark.id,
    ])
  })
  const taken = JSON.parse(accepted.taken) as Taken
  await guest.writeTransaction(async (tx) => {
    for (const table of order) {
      const claimed = await tx.getAll<{ id: string }>(
        `SELECT id FROM ${table} WHERE owner_id = ?`,
        [mark.account],
      )
      const told = new Set(taken[table])
      if (claimed.some(({ id }) => !told.has(id))) throw new Error(notTaken)
      await tx.execute(`DELETE FROM ${table} WHERE ${inList('id')}`, [
        JSON.stringify(claimed.map(({ id }) => id)),
      ])
    }
    if (accepted.settings === 1) await resetGeneralPlan(tx)
    await tx.execute('DELETE FROM guest_imports')
  })
}

/**
 * Every synced table has its place in `order`: a new one does not compile without it. The profile stays: after
 * the sign-in the name is the one of the account, and the guest has theirs again after it.
 */
type Missing = Exclude<keyof typeof taskTables, (typeof order)[number] | 'profiles'>
const complete: Missing extends never ? true : Missing = true
void complete

/** A file of an account opened for a moment, without its space. */
export type AccountFile = { database: CommonPowerSyncDatabase; close: () => Promise<void> }

/**
 * `finishGuestImport` with the file of the account the move names, which `open` gives, null if there is
 * none. Nothing is opened without a move that has not ended.
 */
export async function settleGuestImport(
  guest: CommonPowerSyncDatabase,
  open: ((account: string) => Promise<AccountFile | null>) | undefined,
): Promise<void> {
  // A move that goes on ends first; opening the file is not part of a turn, as it may wait itself.
  await last
  const mark = await readGuestImport(guest)
  if (!mark) return
  if (!open) throw new Error('Перенос гостя не закончен, а файл аккаунта недоступен.')
  const file = await open(mark.account)
  try {
    await finishGuestImport({ guest, account: file && file.database })
  } finally {
    await file?.close()
  }
}

/** How long a move waits for the tasks of the account, in ms. */
const firstLoadWait = 5000

/**
 * Settles once the tasks of the account have reached the device, or cannot now: before a move its labels have to
 * be known, so that the ones of the same name are not made twice. It does not wait for long.
 */
export function untilFirstLoad(account: Pick<TaskSpace, 'watchFirstLoad'>): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      resolve()
      // The watch may tell before it gives its end.
      queueMicrotask(() => stop())
    }
    const timer = setTimeout(done, firstLoadWait)
    const stop = account.watchFirstLoad((load) => load !== 'loading' && done(), done)
  })
}
