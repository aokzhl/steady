import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, expect } from 'vitest'

import {
  openAccountTasks,
  taskSchema,
  type TaskChangeOperation,
  type TaskChangeOutcome,
  type TaskSpace,
  type TaskSyncPorts,
} from '../index.ts'
import { childOccurrenceId, labelLinkId, occurrenceId, profileId } from '../model/derived-id.ts'
import { lastSource, mondayOf, readRule, weekDay } from '../model/recurrence.ts'
import { taskTables } from '../model/task-tables.ts'
import { testNow } from './test-clock.ts'
import { accountA } from './test-spaces.ts'

// Two devices of one account and a Focus between them, for the tests of what syncs.

const access = ['', Buffer.from(JSON.stringify({ sub: accountA })).toString('base64url'), ''].join(
  '.',
)
let dir: string
let opened: TaskSpace[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-devices-'))
})
afterEach(async () => {
  await Promise.all(opened.map((tasks) => tasks.close()))
  opened = []
  await rm(dir, { recursive: true, force: true })
})

type Row = Record<string, string | number | boolean | null>

/** Focus with the rows of one account: it changes a group from its revision alone (ADR-0012). */
export function fakeFocus() {
  const rows = new Map<string, { table: keyof typeof taskTables; values: Row }>()
  const received: TaskChangeOperation[] = []
  const groupsOf = (table: keyof typeof taskTables) =>
    Object.entries(taskTables[table].groups) as [string, { revision: string; columns: string[] }][]
  /** Deletes a row with the ones that refer to it, as Focus does; a result outlives its task. */
  function remove(rowId: string) {
    rows.delete(rowId)
    for (const [id, { table, values }] of rows)
      if (
        table !== 'time_tool_results' &&
        [values.task_id, values.parent_id, values.parent_occurrence_id].includes(rowId)
      )
        remove(id)
  }
  /**
   * The first change of a day of a series, or of a subtask for one, as Focus takes it: a change of what every device computed,
   * by the groups that differ from that.
   */
  function change(operation: TaskChangeOperation, data: Row, revisions: Row): TaskChangeOutcome {
    const { id, row_id: rowId, table } = operation
    const parent = data.parent_occurrence_id ?? null
    const source = { period: data.period as 'day' | 'week', on: String(data.source_on) }
    const task = String(data.task_id)
    const ofProfile = table === 'profiles'
    const onlyId = ofProfile
      ? profileId(accountA)
      : parent
        ? childOccurrenceId(task, String(parent))
        : occurrenceId(task, source)
    if (rowId !== onlyId) return { id, status: 'rejected', reason: 'invalid' }
    const day = source.period === 'day' ? source.on : null
    const computed: Row = ofProfile
      ? { display_name: null }
      : { scheduled_on: day, completed: false, skipped: false }
    const { values } = rows.get(rowId) ?? { values: { ...data, ...computed, ...revisions } }
    rows.set(rowId, { table, values })
    const groups = groupsOf(table).map(([name, { revision, columns }]) => {
      const told = columns.filter((column) => column in computed)
      const same = (row: Row) =>
        told.every((c) => (data[c] ?? (c === 'skipped' ? false : null)) === (row[c] ?? computed[c]))
      return { name, revision, columns, chosen: !same(computed) && !same(values) }
    })
    for (const { name, revision, columns, chosen } of groups) {
      if (!chosen) continue
      if (Number(values[revision]) !== 1 || !goesWithRule({ ...values, ...data }))
        return {
          id,
          status: 'conflict',
          confirmed: Object.fromEntries(columns.map((c) => [c, values[c] ?? null])),
          revisions: { [name]: Number(values[revision]) },
        }
      for (const column of columns) values[column] = data[column] ?? null
      values[revision] = 2
    }
    return {
      id,
      status: 'applied',
      revisions: Object.fromEntries(groups.map((g) => [g.name, Number(values[g.revision])])),
    }
  }
  /** What Focus checks of an occurrence (`valid` in `focus/task_changes/tables/tasks.py`). */
  function isValid(row: Row) {
    const { period = null, planned_time: time = null, scheduled_on: planned = null } = row
    const marked = Boolean(row.completed) === ((row.completed_at ?? null) !== null)
    if (!marked || (row.completed && row.skipped)) return false
    if (period === null) return time === null || planned !== null
    const isMonday = weekDay(String(row.source_on)) === 1
    return time === null && (period === 'week' ? isMonday : !row.skipped)
  }
  /** Whether the day of a week is one of it, or the series ended with this week (`WITHIN_ITS_WEEK`). */
  function goesWithRule({
    period,
    scheduled_on: planned = null,
    source_on: on,
    task_id: task,
  }: Row) {
    if (period !== 'week' || planned === null || mondayOf(String(planned)) === on) return true
    const last = lastSource(readRule(rows.get(String(task))?.values.recurrence) ?? [])
    return last?.period === 'week' && last.on === on
  }
  function apply(operation: TaskChangeOperation): TaskChangeOutcome {
    const { id, row_id: rowId, table } = operation
    received.push(operation)
    if (operation.op === 'put') {
      if (operation.table === 'task_labels') {
        const { task_id: task, label_id: label } = operation.data
        const given = rows.get(label)
        if (rowId !== labelLinkId(task, label)) return { id, status: 'rejected', reason: 'invalid' }
        if (!rows.has(task) || !given || given.values.deleted_at)
          return { id, status: 'rejected', reason: 'refused' }
      }
      const refersTo = ['parent_id', 'task_id', 'parent_occurrence_id', 'occurrence_id'].map(
        (column) => (operation.data as Row)[column] ?? null,
      )
      if (refersTo.some((each) => each !== null && !rows.has(String(each))))
        return { id, status: 'rejected', reason: 'refused' }
      const revisions = Object.fromEntries(groupsOf(table).map(([, group]) => [group.revision, 1]))
      const data = operation.data as Row
      if (table === 'task_occurrences' && !isValid(data))
        return { id, status: 'rejected', reason: 'invalid' }
      if (table === 'profiles' || (data.period ?? data.parent_occurrence_id) != null)
        return change(operation, data, revisions)
      const there = rows.get(rowId)
      if (there && Object.entries(data).some(([name, value]) => there.values[name] !== value))
        return { id, status: 'rejected', reason: 'refused' }
      if (!there) rows.set(rowId, { table, values: { ...data, ...revisions } })
      return { id, status: 'applied', revisions: {} }
    }
    if (operation.op === 'delete') {
      remove(rowId)
      return { id, status: 'applied', revisions: {} }
    }
    const row = rows.get(rowId)
    if (!row) return { id, status: 'rejected', reason: 'refused' }
    const data = operation.data as Row
    const [name, group] = groupsOf(table).find(([, each]) =>
      each.columns.some((column) => column in data),
    )!
    const revision = Number(row.values[group.revision])
    const isCurrent = (operation.expected as Record<string, number>)[name] === revision
    const changed = { ...row.values, ...data }
    if (table === 'task_occurrences' && isCurrent && !isValid(changed))
      return { id, status: 'rejected', reason: 'invalid' }
    if (!isCurrent || (table === 'task_occurrences' && !goesWithRule(changed)))
      return {
        id,
        status: 'conflict',
        confirmed: Object.fromEntries(group.columns.map((c) => [c, row.values[c] ?? null])),
        revisions: { [name]: revision },
      }
    Object.assign(row.values, data, { [group.revision]: revision + 1 })
    return { id, status: 'applied', revisions: { [name]: revision + 1 } }
  }
  return {
    rows,
    received,
    apply,
    online: true,
    /** Whether the session of the account is open, so its access token can be renewed. */
    signedIn: true,
    /** Answers instead of `apply`; null leaves the request to it. */
    respond: null as
      | null
      | ((operations: TaskChangeOperation[]) => TaskChangeOutcome[] | 'invalid' | null),
  }
}
export type Focus = ReturnType<typeof fakeFocus>

export const databases = new WeakMap<TaskSpace, PowerSyncDatabase>()

/** One device of the account with a file of its own. */
export function device(
  name: string,
  focus: Focus,
  ports: Pick<TaskSyncPorts, 'now' | 'monotonic' | 'after' | 'sleep'> = {},
) {
  const database = new PowerSyncDatabase({
    schema: taskSchema,
    database: {
      dbFilename: name + '.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
  })
  const tasks = openAccountTasks({
    database,
    owner: accountA,
    endpoint: 'https://steady.test/sync',
    issueSyncToken: async () => null,
    newId: randomUUID,
    authorized: async (request) => (focus.signedIn ? request(access) : null),
    async applyTaskChanges(_access, operations) {
      if (!focus.online) throw new Error('offline')
      return focus.respond?.(operations) ?? operations.map(focus.apply)
    },
    syncDelays: { retryDelayMs: 50, crudUploadThrottleMs: 10 },
    // oxlint-disable-next-line no-restricted-globals -- the pause of the package, shortened
    sleep: () => new Promise((resolve) => setTimeout(resolve, 5)),
    now: testNow,
    ...ports,
  })
  databases.set(tasks, database)
  opened.push(tasks)
  return tasks
}

/** Brings what Focus holds once the queue is sent, as a PowerSync checkpoint does. */
export async function sync(tasks: TaskSpace, focus: Focus) {
  await expect.poll(() => tasks.unsentChanges(), { timeout: 15_000 }).toBe(0)
  await databases.get(tasks)!.writeTransaction(async (tx) => {
    for (const table of Object.keys(taskTables)) await tx.execute(`DELETE FROM ps_data__${table}`)
    for (const [id, { table, values }] of focus.rows)
      await tx.execute(`INSERT INTO ps_data__${table} (id, data) VALUES (?, ?)`, [
        id,
        JSON.stringify(
          Object.fromEntries(
            Object.entries(values).map(([name, value]) => [
              name,
              typeof value === 'boolean' ? Number(value) : value,
            ]),
          ),
        ),
      ])
  })
}
