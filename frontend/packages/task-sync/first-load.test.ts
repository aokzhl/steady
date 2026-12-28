import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, expect, test } from 'vitest'

import {
  guestTaskSchema,
  openAccountTasks,
  openGuestTasks,
  taskSchema,
  type FirstLoad,
  type TaskListItem,
  type TaskSpace,
} from '@steady/task-sync'
import { firstLoadTitle } from '@steady/task-sync/task-list'
import { shownItems, when } from './tooling/watches.ts'

const account = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const encoded = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url')
const token = [encoded({ alg: 'RS256' }), encoded({ sub: account }), 'signature'].join('.')
let dir: string
const opened: TaskSpace[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-first-load-'))
})

afterEach(async () => {
  await Promise.all(opened.splice(0).map((tasks) => tasks.close()))
  await rm(dir, { recursive: true, force: true })
})

const remoteTask = randomUUID()
/** The rows of a task from another device, as the sync service sends them. */
const remoteRows = [
  {
    object_type: 'tasks',
    object_id: remoteTask,
    data: { owner_id: account, title: 'С другого устройства' },
  },
  {
    object_type: 'task_occurrences',
    object_id: randomUUID(),
    data: { owner_id: account, task_id: remoteTask, completed: 0 },
  },
]

/** What PowerSync Service streams for the first checkpoint with `remoteRows`. */
function firstCheckpoint() {
  const bucket = 'mine[]'
  const last_op_id = String(remoteRows.length)
  return [
    {
      checkpoint: {
        last_op_id,
        buckets: [{ bucket, checksum: 0, count: remoteRows.length, priority: 3 }],
      },
    },
    {
      data: {
        bucket,
        after: '0',
        next_after: last_op_id,
        data: remoteRows.map((row, index) => ({
          ...row,
          op_id: String(index + 1),
          op: 'PUT',
          checksum: 0,
          subkey: row.object_id,
          data: JSON.stringify(row.data),
        })),
      },
    },
    { checkpoint_complete: { last_op_id } },
  ]
}

/** A sync service behind `fetch`: without a network, then connected, then sending the tasks. */
function fakeService() {
  let answer = () => {}
  const answered = new Promise<void>((resolve) => {
    answer = resolve
  })
  const service = {
    network: false,
    /** Sends the first checkpoint to the open connection. */
    answer,
    fetch: (async (url: string, init: RequestInit) => {
      if (!service.network) throw new TypeError('fetch failed')
      if (!url.endsWith('/sync/stream')) return Response.json({ data: {} })
      const lines = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          const send = (line: object) => stream.enqueue(lines.encode(JSON.stringify(line) + '\n'))
          init.signal?.addEventListener('abort', () => stream.error(new Error('aborted')))
          send({ token_expires_in: 3600 })
          void answered.then(() => firstCheckpoint().forEach(send))
        },
      })
      return new Response(body, { headers: { 'content-type': 'application/x-ndjson' } })
    }) as typeof fetch,
  }
  return service
}

function open(owner: 'guest' | 'account', service = fakeService()) {
  const database = new PowerSyncDatabase({
    schema: owner === 'guest' ? guestTaskSchema : taskSchema,
    database: {
      dbFilename: owner + '.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
    remoteOptions: { customFetch: service.fetch },
  })
  const tasks =
    owner === 'guest'
      ? openGuestTasks({ database, newId: randomUUID })
      : openAccountTasks({
          database,
          owner: account,
          endpoint: 'https://steady.test/sync',
          issueSyncToken: async () => ({ token, expires_in: 600 }),
          authorized: async () => null,
          applyTaskChanges: async () => null,
          newId: randomUUID,
          syncDelays: { retryDelayMs: 50, crudUploadThrottleMs: 10 },
        })
  opened.push(tasks)
  return tasks
}

const closeLast = () => opened.pop()?.close()
const shownInbox = (tasks: TaskSpace) => shownItems(tasks, '2026-12-22', 'inbox')

/** Every state of the first load the space reports, and a wait for one of them. */
function followLoad(tasks: TaskSpace) {
  const states: FirstLoad[] = []
  let wake = () => {}
  tasks.watchFirstLoad((state) => {
    states.push(state)
    wake()
  })
  return {
    states,
    async until(state: FirstLoad) {
      while (states.at(-1) !== state) await new Promise<void>((resolve) => (wake = resolve))
    },
  }
}

test('an account loads its tasks until the first checkpoint, and says when it is offline', async () => {
  const service = fakeService()
  const tasks = open('account', service)
  const load = followLoad(tasks)
  await load.until('offline')
  expect(load.states).toEqual(['loading', 'offline'])

  // Back online the space connects again on its own, and still waits for its tasks.
  service.network = true
  await load.until('loading')
  const titles: string[][] = []
  shownInbox(tasks)((items) => titles.push(items.map(({ title }) => title)))
  service.answer()
  await load.until('loaded')
  expect(load.states).toEqual(['loading', 'offline', 'loading', 'loaded'])
  // The lists show the loaded tasks by then: an empty one is really empty.
  expect(titles.at(-1)).toEqual(['С другого устройства'])

  // Once loaded, the account stays so on this device, also offline.
  await closeLast()
  const reopened = followLoad(open('account'))
  await reopened.until('loaded')
  expect(reopened.states).toEqual(['loaded'])
})

test('a task created before the first load is listed at once and does not end it', async () => {
  const tasks = open('account')
  const load = followLoad(tasks)
  await load.until('offline')
  await tasks.createTask({ title: 'Создана до загрузки', day: null })
  await when<TaskListItem[]>(
    shownInbox(tasks),
    (items) => items[0]?.title === 'Создана до загрузки',
  )
  expect(load.states).toEqual(['loading', 'offline'])
})

test('a file that synced with an earlier version is loaded', async () => {
  await open('account').readViewState()
  await closeLast()
  // What PowerSync keeps after a full checkpoint: the lowest priority stands for all of them.
  const file = new DatabaseSync(join(dir, 'account.sqlite'))
  file.exec('INSERT INTO ps_sync_state (priority, last_synced_at) VALUES (2147483647, 1766300000)')
  file.close()
  const load = followLoad(open('account'))
  await load.until('loaded')
  expect(load.states).toEqual(['loaded'])
})

test('the guest has nothing to load', async () => {
  const load = followLoad(open('guest'))
  await load.until('loaded')
  expect(load.states).toEqual(['loaded'])
})

test('an empty list says whether its tasks are still to come', () => {
  expect(firstLoadTitle('loading')).toBe('Загружаем задачи…')
  expect(firstLoadTitle('offline')).toBe('Нет связи. Задачи загрузятся, когда появится сеть.')
  expect(firstLoadTitle('loaded')).toBeNull()
})
