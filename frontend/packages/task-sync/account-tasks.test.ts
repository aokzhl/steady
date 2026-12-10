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

/** A fake Focus behind the port: records every upload and answers from `respond`. */
type FakeFocus = {
  session: string | null
  uploads: TaskChangeOperation[][]
  respond: (operations: TaskChangeOperation[]) => Promise<TaskChangeOutcome[]>
  ports: Pick<TaskSyncPorts, 'authorized' | 'applyTaskChanges'>
}

function fakeFocus() {
  const focus: FakeFocus = {
    session: accountA,
    uploads: [],
    respond: async (operations) =>
      operations.map((operation) => ({ id: operation.id, status: 'applied' })),
    ports: {
      authorized: (async (request: (access: string) => Promise<unknown>) =>
        focus.session && request(accessTokenFor(focus.session))) as TaskSyncPorts['authorized'],
      async applyTaskChanges(_access: string, operations: TaskChangeOperation[]) {
        focus.uploads.push(operations)
        return focus.respond(operations)
      },
    },
  }
  return focus
}

function open(owner = accountA, focus = fakeFocus()) {
  const tasks = openAccountTasks({
    database: new PowerSyncDatabase({
      schema: taskSchema,
      database: {
        dbFilename: owner + '.sqlite',
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    }),
    owner,
    endpoint: 'https://steady.test/sync',
    issueSyncToken: async () => null,
    newId: randomUUID,
    ...focus.ports,
  })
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
