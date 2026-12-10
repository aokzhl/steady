import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, expect, test } from 'vitest'

import {
  openAccountTasks,
  taskSchema,
  type AccountTasks,
  type TaskChangeOperation,
  type TaskChangeOutcome,
  type TaskOccurrence,
  type TaskSyncPorts,
} from '@steady/task-sync'

const accountA = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const accountB = '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78'
let dir: string
const opened: AccountTasks[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-task-sync-'))
})

afterEach(async () => {
  await Promise.all(opened.splice(0).map((tasks) => tasks.close()))
  await rm(dir, { recursive: true, force: true })
})

function accessTokenFor(sub: string) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return [part({ alg: 'RS256' }), part({ sub, aud: 'steady-focus' }), 'signature'].join('.')
}

/**
 * A fake Focus behind the port: records every upload and answers from `respond`,
 * which by default applies changes by field revisions like Focus does.
 */
type FakeFocus = {
  session: string | null
  uploads: TaskChangeOperation[][]
  /** Confirmed completion of each occurrence and the revision it was last changed in. */
  occurrences: Map<string, { completed: boolean; revision: number }>
  respond: (operations: TaskChangeOperation[]) => Promise<TaskChangeOutcome[]>
  ports: Pick<TaskSyncPorts, 'authorized' | 'applyTaskChanges'>
}

function fakeFocus() {
  const focus: FakeFocus = {
    session: accountA,
    uploads: [],
    occurrences: new Map(),
    respond: async (operations) => operations.map(applyByRevision),
    ports: {
      authorized: (async (request: (access: string) => Promise<unknown>) =>
        focus.session && request(accessTokenFor(focus.session))) as TaskSyncPorts['authorized'],
      async applyTaskChanges(_access: string, operations: TaskChangeOperation[]) {
        focus.uploads.push(operations)
        return focus.respond(operations)
      },
    },
  }
  const answered = new Map<string, TaskChangeOutcome>()
  function applyByRevision(operation: TaskChangeOperation): TaskChangeOutcome {
    const known = answered.get(operation.id)
    if (known) return known
    let outcome: TaskChangeOutcome
    if (operation.op === 'put') {
      if (operation.table === 'task_occurrences')
        focus.occurrences.set(operation.row_id, {
          completed: operation.data.completed,
          revision: 1,
        })
      outcome = { id: operation.id, status: 'applied', revisions: {} }
    } else {
      const current = focus.occurrences.get(operation.row_id)
      if (!current) outcome = { id: operation.id, status: 'rejected' }
      else if (current.revision !== operation.expected.completed)
        outcome = {
          id: operation.id,
          status: 'conflict',
          confirmed: { completed: current.completed },
          revisions: { completed: current.revision },
        }
      else {
        current.completed = operation.data.completed
        current.revision += 1
        outcome = {
          id: operation.id,
          status: 'applied',
          revisions: { completed: current.revision },
        }
      }
    }
    answered.set(operation.id, outcome)
    return outcome
  }
  return focus
}

const databases = new WeakMap<AccountTasks, PowerSyncDatabase>()
const database = (tasks: AccountTasks) => databases.get(tasks)!

function open(owner = accountA, focus = fakeFocus()) {
  const file = new PowerSyncDatabase({
    schema: taskSchema,
    database: {
      dbFilename: owner + '.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
  })
  const tasks = openAccountTasks({
    database: file,
    owner,
    endpoint: 'https://steady.test/sync',
    issueSyncToken: async () => null,
    newId: randomUUID,
    ...focus.ports,
  })
  databases.set(tasks, file)
  opened.push(tasks)
  return tasks
}

async function closeLast() {
  await opened.pop()?.close()
}

function nextList(tasks: AccountTasks, day: string) {
  const lists: TaskOccurrence[][] = []
  const waiters: (() => void)[] = []
  const stop = tasks.watchDay(day, (list) => {
    lists.push(list)
    waiters.splice(0).forEach((wake) => wake())
  })
  async function until(predicate: (list: TaskOccurrence[]) => boolean) {
    for (;;) {
      const found = lists.findLast(predicate)
      if (found) return found
      await new Promise<void>((resolve) => waiters.push(resolve))
    }
  }
  return { until, stop }
}

async function eventually(check: () => Promise<boolean> | boolean, timeout = 15_000) {
  const deadline = Date.now() + timeout
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Timed out')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

test('a task created without a session is listed at once and after reopening the file', async () => {
  const focus = fakeFocus()
  focus.session = null
  const tasks = open(accountA, focus)
  const today = nextList(tasks, '2026-12-10')
  const created = await tasks.createTask({ title: '  Позвонить врачу ', day: '2026-12-10' })
  await tasks.createTask({ title: 'Завтрашнее дело', day: '2026-12-11' })
  const expected = [{ ...created, title: 'Позвонить врачу', completed: false }]
  expect(await today.until((list) => list.length > 0)).toEqual(expected)
  today.stop()
  await closeLast()

  const reopened = nextList(open(accountA, focus), '2026-12-10')
  expect(await reopened.until((list) => list.length > 0)).toEqual(expected)
  reopened.stop()
})

test('a created task travels to Focus as one transaction and leaves the queue', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const created = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await eventually(async () => (await tasks.unsentChanges()) === 0)
  expect(focus.uploads).toEqual([
    [
      {
        id: expect.any(String),
        table: 'tasks',
        op: 'put',
        row_id: created.taskId,
        data: { title: 'Позвонить врачу' },
      },
      {
        id: expect.any(String),
        table: 'task_occurrences',
        op: 'put',
        row_id: created.id,
        data: { task_id: created.taskId, scheduled_on: '2026-12-10', completed: false },
      },
    ],
  ])
  expect(new Set(focus.uploads[0]!.map((operation) => operation.id)).size).toBe(2)
})

test('a failed upload stays queued and is retried with the same operation ids', async () => {
  const focus = fakeFocus()
  const reply = focus.respond
  focus.respond = async () => {
    throw new Error('Focus is unavailable')
  }
  const tasks = open(accountA, focus)
  await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await eventually(() => focus.uploads.length === 1)
  expect(await tasks.unsentChanges()).toBe(2)

  focus.respond = reply
  await tasks.createTask({ title: 'Купить хлеб', day: '2026-12-10' })
  await eventually(async () => (await tasks.unsentChanges()) === 0)
  expect(focus.uploads[1]).toEqual(focus.uploads[0])
  expect(focus.uploads.map((upload) => upload[0]!.data)).toEqual([
    { title: 'Позвонить врачу' },
    { title: 'Позвонить врачу' },
    { title: 'Купить хлеб' },
  ])
})

test('a rejected operation leaves the queue so the next task is sent', async () => {
  const focus = fakeFocus()
  const reply = focus.respond
  focus.respond = async (operations) =>
    operations.map((operation) => ({ id: operation.id, status: 'rejected' }))
  const tasks = open(accountA, focus)
  await tasks.createTask({ title: 'Отклонённая задача', day: '2026-12-10' })
  await eventually(async () => (await tasks.unsentChanges()) === 0)
  focus.respond = reply
  await tasks.createTask({ title: 'Следующая задача', day: '2026-12-10' })
  await eventually(async () => (await tasks.unsentChanges()) === 0)
  expect(focus.uploads.map((upload) => upload[0]!.data)).toEqual([
    { title: 'Отклонённая задача' },
    { title: 'Следующая задача' },
  ])
})

test('the queue of A is never sent while the session belongs to B', async () => {
  const focus = fakeFocus()
  focus.session = accountB
  const tasks = open(accountA, focus)
  await tasks.createTask({ title: 'Задача A', day: '2026-12-10' })
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(focus.uploads).toEqual([])
  expect(await tasks.unsentChanges()).toBe(2)
})

test('a task needs a title and a calendar day', async () => {
  const tasks = open()
  await expect(tasks.createTask({ title: '   ', day: '2026-12-10' })).rejects.toThrow()
  await expect(tasks.createTask({ title: 'x'.repeat(501), day: '2026-12-10' })).rejects.toThrow()
  await expect(tasks.createTask({ title: 'Дело', day: '10.12.2026' })).rejects.toThrow()
  expect(await tasks.unsentChanges()).toBe(0)
})

/** Completion changes sent to Focus, in order, as `[completed, expected revision]`. */
function sentMarks(focus: FakeFocus) {
  return focus.uploads
    .flat()
    .flatMap((operation) =>
      operation.op === 'patch' ? [[operation.data.completed, operation.expected.completed]] : [],
    )
}

async function delivered(tasks: AccountTasks) {
  await eventually(async () => (await tasks.unsentChanges()) === 0)
}

test('marking and unmarking is listed at once and sent with the revision it was made on', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const today = nextList(tasks, '2026-12-10')
  const created = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await tasks.setCompleted(created.id, true)
  expect(await today.until((list) => list[0]?.completed === true)).toEqual([
    { ...created, completed: true },
  ])
  await delivered(tasks)
  // The unmark is made on top of the confirmed mark before any checkpoint arrives.
  await tasks.setCompleted(created.id, false)
  expect(await today.until((list) => list[0]?.completed === false)).toEqual([created])
  await delivered(tasks)
  today.stop()

  expect(focus.uploads.at(1)).toEqual([
    {
      id: expect.any(String),
      table: 'task_occurrences',
      op: 'patch',
      row_id: created.id,
      data: { completed: true },
      expected: { completed: 1 },
    },
  ])
  expect(sentMarks(focus)).toEqual([
    [true, 1],
    [false, 2],
  ])
  expect(focus.occurrences.get(created.id)).toEqual({ completed: false, revision: 3 })
})

test('repeated marks without a session are sent in order, each on the previous one', async () => {
  const focus = fakeFocus()
  focus.session = null
  const tasks = open(accountA, focus)
  const created = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await tasks.setCompleted(created.id, true)
  await tasks.setCompleted(created.id, false)
  await tasks.setCompleted(created.id, true)
  expect(await tasks.unsentChanges()).toBe(5)
  await closeLast()

  const reopened = open(accountA, focus)
  focus.session = accountA
  await delivered(reopened)
  expect(sentMarks(focus)).toEqual([
    [true, 1],
    [false, 2],
    [true, 3],
  ])
  expect(focus.occurrences.get(created.id)).toEqual({ completed: true, revision: 4 })
})

test('a mark retried after a lost answer changes Focus once and the next mark follows it', async () => {
  const focus = fakeFocus()
  const answer = focus.respond
  let lost = false
  focus.respond = async (operations) => {
    const outcomes = await answer(operations)
    if (!lost && operations.some((operation) => operation.op === 'patch')) {
      lost = true
      throw new Error('The answer was lost')
    }
    return outcomes
  }
  focus.session = null
  const tasks = open(accountA, focus)
  const created = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await tasks.setCompleted(created.id, true)
  await tasks.setCompleted(created.id, false)
  focus.session = accountA
  await delivered(tasks)
  const marks = focus.uploads.flat().filter((operation) => operation.op === 'patch')
  expect(marks.map((operation) => operation.id)).toEqual([marks[0]!.id, marks[0]!.id, marks[2]!.id])
  expect(sentMarks(focus)).toEqual([
    [true, 1],
    [true, 1],
    [false, 2],
  ])
  expect(focus.occurrences.get(created.id)).toEqual({ completed: false, revision: 3 })
})

test('a mark is made on the revision that the synced occurrence carries', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, { completed: true, revision: 7 })
  focus.occurrences.set(occurrence, { completed: true, revision: 7 })
  await tasks.setCompleted(occurrence, false)
  await delivered(tasks)
  expect(sentMarks(focus)).toEqual([[false, 7]])
})

test('after a conflict the marks made on top of it are not sent', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, { completed: false, revision: 1 })
  // Another device has marked the occurrence since this one last synced.
  focus.occurrences.set(occurrence, { completed: true, revision: 2 })
  focus.session = null
  await tasks.setCompleted(occurrence, true)
  await tasks.setCompleted(occurrence, false)
  focus.session = accountA
  await delivered(tasks)
  expect(sentMarks(focus)).toEqual([[true, 1]])
  expect(focus.occurrences.get(occurrence)).toEqual({ completed: true, revision: 2 })
})

test('only a change of the completion is recorded', async () => {
  const focus = fakeFocus()
  focus.session = null
  const tasks = open(accountA, focus)
  const created = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await tasks.setCompleted(created.id, false)
  expect(await tasks.unsentChanges()).toBe(2)
  await expect(tasks.setCompleted(randomUUID(), true)).rejects.toThrow()
  await tasks.close()
  await expect(tasks.setCompleted(created.id, true)).rejects.toThrow()
})

/**
 * An occurrence as a PowerSync checkpoint stores it. Writing the synced table directly
 * stands in for the sync service, which these tests do not run.
 */
async function synced(tasks: AccountTasks, state: { completed: boolean; revision: number }) {
  const task = randomUUID()
  const occurrence = randomUUID()
  await database(tasks).writeTransaction(async (tx) => {
    await tx.execute('INSERT INTO ps_data__tasks (id, data) VALUES (?, ?)', [
      task,
      JSON.stringify({ owner_id: accountA, title: 'С другого устройства' }),
    ])
    await tx.execute('INSERT INTO ps_data__task_occurrences (id, data) VALUES (?, ?)', [
      occurrence,
      JSON.stringify({
        task_id: task,
        owner_id: accountA,
        scheduled_on: '2026-12-10',
        completed: state.completed ? 1 : 0,
        completed_revision: state.revision,
      }),
    ])
  })
  return occurrence
}
