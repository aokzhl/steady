import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  openAccountTasks,
  taskSchema,
  type TaskChangeOperation,
  type TaskChangeOutcome,
  type TaskDetails,
  type TaskList,
  type TaskOccurrence,
  type TaskSpace,
  type TaskSyncPorts,
} from '@steady/task-sync'
import { itemsOf, shownDay } from './tooling/watches.ts'

const accountA = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const accountB = '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78'
let dir: string
const opened: TaskSpace[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-task-sync-'))
})

afterEach(async () => {
  await Promise.all(opened.splice(0).map((tasks) => tasks.close()))
  await rm(dir, { recursive: true, force: true })
})

function accessTokenFor(sub: string, issued = 0) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return [part({ alg: 'RS256' }), part({ sub, aud: 'steady-focus', issued }), 'signature'].join('.')
}

type TaskGroupName = 'title' | 'priority' | 'note' | 'deleted'
const groupOfColumn = {
  title: 'title',
  priority: 'priority',
  note: 'note',
  deleted_at: 'deleted',
} as const

/**
 * A fake device session and Focus behind the ports. Focus answers from `respond`, which by
 * default applies changes by field revisions like Focus does. The session renews the access
 * token once after Focus answers 401, as `@steady/native-session` does.
 */
type FakeFocus = {
  /** The account of the device session; null once sso has closed it. */
  session: string | null
  /** Whether sso refuses to renew the session, which then closes. */
  refreshRefused: boolean
  renewals: number
  uploads: TaskChangeOperation[][]
  /** The account of the access token each upload was sent with. */
  senders: string[]
  /** Pauses the package asked for between upload attempts. */
  pauses: number[]
  tasks: Map<string, { title: string }>
  /** The groups of each task with their values and revisions. */
  edited: Map<string, Record<TaskGroupName, { value: string | null; revision: number }>>
  /** Confirmed completion of each occurrence and the revision it was last changed in. */
  occurrences: Map<string, { completed: boolean; revision: number }>
  /** Confirmed planned time of each occurrence and the revision of its schedule. */
  times: Map<string, { plannedTime: number | null; revision: number }>
  /** The version of each occurrence, which a change of any group moves on. */
  versions: Map<string, number>
  scheduled: Map<string, { task_id: string; scheduled_on: string | null }>
  /** The data of every creation Focus received, by row. */
  created: Map<string, Record<string, unknown>>
  respond: (operations: TaskChangeOperation[]) => Promise<TaskChangeOutcome[] | 'invalid'>
  /** Makes Focus answer 401 to every access token issued so far, as after their 10 minutes. */
  expireAccess: () => void
  /** Opens a new device session with a fresh access token, as a sign-in does. */
  signIn: (account: string) => void
  ports: Pick<TaskSyncPorts, 'authorized' | 'applyTaskChanges' | 'sleep'>
}

const subjectOf = (token: string) =>
  JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as {
    sub: string
    issued: number
  }

function fakeFocus() {
  let issued = 0
  let expiredUpTo = -1
  const focus: FakeFocus = {
    session: accountA,
    refreshRefused: false,
    renewals: 0,
    uploads: [],
    senders: [],
    pauses: [],
    tasks: new Map(),
    edited: new Map(),
    occurrences: new Map(),
    times: new Map(),
    versions: new Map(),
    scheduled: new Map(),
    created: new Map(),
    respond: async (operations) => operations.map(applyByRevision),
    expireAccess: () => {
      expiredUpTo = issued
    },
    signIn: (account) => {
      focus.session = account
      focus.refreshRefused = false
      issued += 1
    },
    ports: {
      authorized: (async (request: (access: string) => Promise<unknown>) => {
        if (!focus.session) return null
        const first = await request(accessTokenFor(focus.session, issued))
        if (first !== null) return first
        focus.renewals += 1
        if (focus.refreshRefused) {
          focus.session = null
          return null
        }
        issued += 1
        return request(accessTokenFor(focus.session, issued))
      }) as TaskSyncPorts['authorized'],
      async applyTaskChanges(access: string, operations: TaskChangeOperation[]) {
        if (subjectOf(access).issued <= expiredUpTo) return null
        focus.uploads.push(operations)
        focus.senders.push(subjectOf(access).sub)
        return focus.respond(operations)
      },
      async sleep(ms) {
        focus.pauses.push(ms)
        // oxlint-disable-next-line no-restricted-globals -- the pause the package asked for, shortened
        await new Promise((resolve) => setTimeout(resolve, 5))
      },
    },
  }
  const answered = new Map<string, TaskChangeOutcome>()
  function applyByRevision(operation: TaskChangeOperation): TaskChangeOutcome {
    const known = answered.get(operation.id)
    if (known) return known
    let outcome: TaskChangeOutcome
    const row = operation.row_id
    if (operation.op === 'put') {
      focus.created.set(row, operation.data)
      if (operation.table === 'task_occurrences') {
        const { data } = operation
        focus.occurrences.set(row, { completed: data.completed ?? false, revision: 1 })
        focus.times.set(row, { plannedTime: data.planned_time ?? null, revision: 1 })
        focus.versions.set(row, 1)
        focus.scheduled.set(row, { task_id: data.task_id, scheduled_on: data.scheduled_on ?? null })
      } else if (operation.table === 'tasks') {
        const { title, priority = null, note = null } = operation.data
        focus.tasks.set(row, { title })
        focus.edited.set(row, {
          title: { value: title, revision: 1 },
          priority: { value: priority, revision: 1 },
          note: { value: note, revision: 1 },
          deleted: { value: null, revision: 1 },
        })
      }
      outcome = { id: operation.id, status: 'applied', revisions: {} }
    } else if (operation.table === 'tasks' && operation.op === 'patch' && focus.edited.has(row)) {
      const task = focus.edited.get(row)!
      const [column, value] = Object.entries(operation.data)[0] as [
        keyof typeof groupOfColumn,
        string,
      ]
      const name = groupOfColumn[column]
      if (task[name].revision === operation.expected[name]) {
        const revision = Math.max(...Object.values(task).map((group) => group.revision)) + 1
        task[name] = { value, revision }
        outcome = { id: operation.id, status: 'applied', revisions: { [name]: revision } }
      } else
        outcome = {
          id: operation.id,
          status: 'conflict',
          confirmed: { [column]: task[name].value },
          revisions: { [name]: task[name].revision },
        }
    } else if (operation.table === 'task_occurrences' && operation.op === 'patch') {
      const completion = focus.occurrences.get(row)
      // Tests that set a completion directly leave the schedule at its first revision.
      const time = completion && (focus.times.get(row) ?? { plannedTime: null, revision: 1 })
      if (time) focus.times.set(row, time)
      const { data, expected } = operation
      const groups = {
        ...('completed' in data ? { completed: completion } : {}),
        ...('planned_time' in data || 'scheduled_on' in data ? { schedule: time } : {}),
      }
      if (!completion || !time)
        outcome = { id: operation.id, status: 'rejected', reason: 'refused' }
      else if (
        Object.entries(groups).some(
          ([name, group]) => group!.revision !== expected[name as 'schedule'],
        )
      )
        outcome = {
          id: operation.id,
          status: 'conflict',
          confirmed: {
            ...('completed' in groups ? { completed: completion.completed } : {}),
            ...('schedule' in groups
              ? {
                  scheduled_on: focus.scheduled.get(row)?.scheduled_on ?? null,
                  planned_time: time.plannedTime,
                }
              : {}),
          },
          revisions: Object.fromEntries(
            Object.entries(groups).map(([name, group]) => [name, group!.revision]),
          ),
        }
      else {
        const version =
          Math.max(focus.versions.get(row) ?? 1, completion.revision, time.revision) + 1
        focus.versions.set(row, version)
        if ('completed' in groups)
          Object.assign(completion, { completed: data.completed, revision: version })
        if ('schedule' in groups) {
          const { planned_time: plannedTime = time.plannedTime } = data
          Object.assign(time, { plannedTime, revision: version })
          if (data.scheduled_on !== undefined)
            focus.scheduled.get(row)!.scheduled_on = data.scheduled_on
        }
        outcome = {
          id: operation.id,
          status: 'applied',
          revisions: Object.fromEntries(Object.keys(groups).map((name) => [name, version])),
        }
      }
    } else if (operation.op === 'delete') {
      for (const rows of [
        focus.tasks,
        focus.edited,
        focus.occurrences,
        focus.times,
        focus.scheduled,
      ])
        rows.delete(row)
      outcome = { id: operation.id, status: 'applied', revisions: {} }
    } else outcome = { id: operation.id, status: 'rejected', reason: 'refused' }
    answered.set(operation.id, outcome)
    return outcome
  }
  return focus
}

const databases = new WeakMap<TaskSpace, PowerSyncDatabase>()
const database = (tasks: TaskSpace) => databases.get(tasks)!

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
    syncDelays: { retryDelayMs: 50, crudUploadThrottleMs: 10 },
    ...focus.ports,
  })
  databases.set(tasks, file)
  opened.push(tasks)
  return tasks
}

async function closeLast() {
  await opened.pop()?.close()
}

/** The tasks planned for `day` each time they change. */
function nextList(tasks: TaskSpace, day: string) {
  const lists: TaskOccurrence[][] = []
  const waiters: (() => void)[] = []
  const watch = shownDay(tasks, day)
  const stop = watch((list) => {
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

const plain = ({ id, taskId, title, completed }: TaskOccurrence) => ({
  id,
  taskId,
  title,
  completed,
})
const plainList = (list: TaskOccurrence[]) => list.map(plain)

/** The day's tasks as they are listed now. */
async function listed(tasks: TaskSpace, day = '2026-12-10') {
  const watch = nextList(tasks, day)
  const list = await watch.until(() => true)
  watch.stop()
  return list
}

/** Keeps the answers of Focus back until released, so what waits in the queue can be counted. */
function holdAnswers(focus: FakeFocus) {
  const { respond } = focus
  let release = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  focus.respond = async (operations) => {
    await released
    return respond(operations)
  }
  return release
}

async function eventually(check: () => Promise<boolean> | boolean, timeout = 15_000) {
  await vi.waitUntil(check, { timeout, interval: 20 })
}

test('a task created without a session is listed at once and after reopening the file', async () => {
  const focus = fakeFocus()
  focus.session = null
  const tasks = open(accountA, focus)
  const today = nextList(tasks, '2026-12-10')
  const created = await tasks.createTask({ title: '  Позвонить врачу ', day: '2026-12-10' })
  await tasks.createTask({ title: 'Завтрашнее дело', day: '2026-12-11' })
  const expected = [{ ...plain(created), title: 'Позвонить врачу', completed: false }]
  expect(plainList(await today.until((list) => list.length > 0))).toEqual(expected)
  today.stop()
  await closeLast()

  const reopened = nextList(open(accountA, focus), '2026-12-10')
  const [kept] = await reopened.until((list) => list.length > 0)
  expect(plainList([kept!])).toEqual(expected)
  // The change still waits: without a session it needs a sign-in.
  expect(['pending', 'signInRequired']).toContain(kept!.delivery.state)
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
        data: { title: 'Позвонить врачу', created_at: expect.any(String) },
      },
      {
        id: expect.any(String),
        table: 'task_occurrences',
        op: 'put',
        row_id: created.id,
        data: {
          task_id: created.taskId,
          scheduled_on: '2026-12-10',
          completed: false,
          time_zone: expect.any(String),
        },
      },
    ],
  ])
  expect(new Set(focus.uploads[0]!.map((operation) => operation.id)).size).toBe(2)
})

test('a failed upload stays queued and is retried after growing pauses with the same ids', async () => {
  const focus = fakeFocus()
  const reply = focus.respond
  let failures = 3
  focus.respond = async (operations) => {
    if (failures-- > 0) throw new Error('Focus is unavailable')
    return reply(operations)
  }
  const tasks = open(accountA, focus)
  await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  expect(focus.pauses).toEqual([1000, 2000, 4000])
  expect(focus.uploads).toHaveLength(4)
  for (const upload of focus.uploads) expect(upload).toEqual(focus.uploads[0])

  // A delivery starts the pauses over.
  failures = 1
  await tasks.createTask({ title: 'Купить хлеб', day: '2026-12-10' })
  await delivered(tasks)
  expect(focus.pauses).toEqual([1000, 2000, 4000, 1000])
  expect(focus.uploads.map((upload) => titleOf(upload[0]!))).toEqual([
    ...Array(4).fill('Позвонить врачу'),
    'Купить хлеб',
    'Купить хлеб',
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
  expect(focus.uploads.map((upload) => titleOf(upload[0]!))).toEqual([
    'Отклонённая задача',
    'Следующая задача',
  ])
})

test('the queue of A is never sent while the session belongs to B', async () => {
  const focus = fakeFocus()
  focus.session = accountB
  const tasks = open(accountA, focus)
  await tasks.createTask({ title: 'Задача A', day: '2026-12-10' })
  // Each attempt that sent nothing asks for a pause before the next one.
  await eventually(() => focus.pauses.length >= 3 || focus.uploads.length > 0)
  expect(focus.uploads).toEqual([])
  expect(await tasks.unsentChanges()).toBe(2)
})

test('a task without a date goes to Focus without a day', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const created = await tasks.createTask({ title: 'Когда-нибудь', day: null })
  expect(created).toMatchObject({ scheduledOn: null, delivery: { state: 'pending' } })
  await delivered(tasks)
  expect(focus.created.get(created.id)).toEqual({
    task_id: created.taskId,
    completed: false,
    time_zone: expect.any(String),
  })
  expect(focus.scheduled.get(created.id)).toEqual({ task_id: created.taskId, scheduled_on: null })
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
      operation.table === 'task_occurrences' &&
      operation.op === 'patch' &&
      'completed' in operation.data
        ? [[operation.data.completed, operation.expected.completed]]
        : [],
    )
}

/** Changes of the planned time sent to Focus, as `[minutes, expected schedule revision]`. */
function sentTimes(focus: FakeFocus) {
  return focus.uploads
    .flat()
    .flatMap((operation) =>
      operation.table === 'task_occurrences' &&
      operation.op === 'patch' &&
      'planned_time' in operation.data
        ? [[operation.data.planned_time, operation.expected.schedule]]
        : [],
    )
}

const titleOf = (operation: TaskChangeOperation) =>
  'data' in operation && 'title' in operation.data ? operation.data.title : undefined

async function delivered(tasks: TaskSpace) {
  await eventually(async () => (await tasks.unsentChanges()) === 0)
}

test('marking and unmarking is listed at once and sent with the revision it was made on', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const today = nextList(tasks, '2026-12-10')
  const created = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await tasks.setCompleted(created.id, true)
  expect(plainList(await today.until((list) => list[0]?.completed === true))).toEqual([
    { ...plain(created), completed: true },
  ])
  await delivered(tasks)
  // The unmark is made on top of the confirmed mark before any checkpoint arrives.
  await tasks.setCompleted(created.id, false)
  expect(plainList(await today.until((list) => list[0]?.completed === false))).toEqual([
    plain(created),
  ])
  await delivered(tasks)
  today.stop()

  expect(focus.uploads.at(1)).toEqual([
    {
      id: expect.any(String),
      table: 'task_occurrences',
      op: 'patch',
      row_id: created.id,
      data: { completed: true, completed_at: expect.any(String) },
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
  const occurrence = await synced(tasks, focus, { completed: true, revision: 7 })
  await tasks.setCompleted(occurrence, false)
  await delivered(tasks)
  expect(sentMarks(focus)).toEqual([[false, 7]])
})

test('after a conflict the marks made on top of it are not sent', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  // Another device has marked the occurrence since this one last synced.
  focus.occurrences.set(occurrence, { completed: true, revision: 2 })
  focus.session = null
  await tasks.setCompleted(occurrence, true)
  await tasks.setCompleted(occurrence, false)
  focus.session = accountA
  await delivered(tasks)
  expect(sentMarks(focus)).toEqual([[true, 1]])
  expect(focus.occurrences.get(occurrence)).toEqual({ completed: true, revision: 2 })
  // The unmark made on top of the conflicting mark is the local side of the conflict.
  expect(await listed(tasks)).toMatchObject([
    { completed: false, delivery: { state: 'conflict', confirmed: true } },
  ])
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
 * Replaces the synced rows with what Focus holds, as a PowerSync checkpoint does once the
 * queue is empty. Writing the synced tables directly stands in for the sync service, which
 * these tests do not run.
 */
async function checkpoint(tasks: TaskSpace, focus: FakeFocus) {
  expect(await tasks.unsentChanges()).toBe(0)
  await database(tasks).writeTransaction(async (tx) => {
    await tx.execute('DELETE FROM ps_data__tasks')
    await tx.execute('DELETE FROM ps_data__task_occurrences')
    for (const [id, { title }] of focus.tasks) {
      const edited = focus.edited.get(id)
      await tx.execute('INSERT INTO ps_data__tasks (id, data) VALUES (?, ?)', [
        id,
        JSON.stringify({
          owner_id: accountA,
          title: edited?.title.value ?? title,
          priority: edited?.priority.value ?? null,
          title_revision: edited?.title.revision ?? 1,
          priority_revision: edited?.priority.revision ?? 1,
          note: edited?.note.value ?? null,
          note_revision: edited?.note.revision ?? 1,
          deleted_at: edited?.deleted.value ?? null,
          deleted_revision: edited?.deleted.revision ?? 1,
        }),
      ])
    }
    for (const [id, { completed, revision }] of focus.occurrences)
      await tx.execute('INSERT INTO ps_data__task_occurrences (id, data) VALUES (?, ?)', [
        id,
        JSON.stringify({
          ...focus.scheduled.get(id),
          owner_id: accountA,
          completed: completed ? 1 : 0,
          completed_revision: revision,
          planned_time: focus.times.get(id)?.plannedTime ?? null,
          schedule_revision: focus.times.get(id)?.revision ?? 1,
        }),
      ])
  })
}

/** An occurrence of a task from another device that Focus holds and a checkpoint brought. */
async function synced(
  tasks: TaskSpace,
  focus: FakeFocus,
  state: { completed: boolean; revision: number },
) {
  const task = randomUUID()
  const occurrence = randomUUID()
  focus.tasks.set(task, { title: 'С другого устройства' })
  focus.occurrences.set(occurrence, { ...state })
  focus.scheduled.set(occurrence, { task_id: task, scheduled_on: '2026-12-10' })
  await checkpoint(tasks, focus)
  return occurrence
}

test('a change is pending until Focus confirms it and the checkpoint with it arrives', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const today = nextList(tasks, '2026-12-10')
  const created = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  expect(created.delivery).toEqual({ state: 'pending' })
  await delivered(tasks)
  expect(await listed(tasks)).toMatchObject([{ id: created.id, delivery: { state: 'pending' } }])
  await checkpoint(tasks, focus)
  await today.until((list) => list[0]?.delivery.state === 'confirmed')

  await tasks.setCompleted(created.id, true)
  await today.until((list) => list[0]?.completed === true && list[0].delivery.state === 'pending')
  await delivered(tasks)
  expect(await listed(tasks)).toMatchObject([{ completed: true, delivery: { state: 'pending' } }])
  await checkpoint(tasks, focus)
  expect(
    await today.until((list) => list[0]?.delivery.state === 'confirmed' && list[0].completed),
  ).toEqual([{ ...created, completed: true, delivery: { state: 'confirmed' } }])
  today.stop()
})

test('an expired access token is renewed once before the change is sent', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  focus.expireAccess()
  await tasks.setCompleted(occurrence, true)
  await delivered(tasks)
  expect(focus.renewals).toBe(1)
  expect(sentMarks(focus)).toEqual([[true, 1]])
  expect(await listed(tasks)).toMatchObject([{ completed: true, delivery: { state: 'pending' } }])
})

test('a closed session asks for a sign-in and the change leaves after signing in again', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const today = nextList(tasks, '2026-12-10')
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  // sso refuses to renew the session once Focus no longer accepts its access token.
  focus.refreshRefused = true
  focus.expireAccess()
  await tasks.setCompleted(occurrence, true)
  expect(await today.until((list) => list[0]?.delivery.state === 'signInRequired')).toMatchObject([
    { id: occurrence, completed: true },
  ])
  expect(focus.session).toBeNull()
  expect(focus.uploads).toEqual([])
  // A closed session is looked at again soon, without growing pauses.
  await eventually(() => focus.pauses.length >= 2)
  expect(new Set(focus.pauses)).toEqual(new Set([5000]))
  expect(await tasks.unsentChanges()).toBe(1)

  focus.signIn(accountA)
  await delivered(tasks)
  expect(sentMarks(focus)).toEqual([[true, 1]])
  await today.until((list) => list[0]?.delivery.state === 'pending')
  await checkpoint(tasks, focus)
  await today.until((list) => list[0]?.delivery.state === 'confirmed' && list[0].completed)
  today.stop()
})

/** Lets the lists be read and holds what was read until `release`. */
function holdReads(tasks: TaskSpace) {
  const file = database(tasks)
  const read = file.readTransaction.bind(file)
  let release = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  let begun = 0
  file.readTransaction = async (...asked) => {
    const answer = await read(...asked)
    begun += 1
    await released
    return answer as never
  }
  return {
    begun: () => begun,
    release() {
      file.readTransaction = read
      release()
    },
  }
}

/** Every mark of the only task `day` lists, from now on. */
function marksOn(tasks: TaskSpace, day: string) {
  const marks: boolean[] = []
  const stop = shownDay(tasks, day)(([task]) => void (task && marks.push(task.completed)))
  return { marks, stop }
}

test('the end of the session does not bring back the list from before the last mark', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  const { marks, stop } = marksOn(tasks, '2026-12-10')
  await eventually(() => marks.length > 0)
  focus.session = null
  const reads = holdReads(tasks)
  await tasks.setCompleted(occurrence, true)
  marks.splice(0)
  // The first look for the session lists the tasks anew, now with «Войдите для синхронизации».
  await eventually(() => focus.pauses.length > 0)
  reads.release()
  await eventually(() => marks.at(-1) === true)
  expect(marks).not.toContain(false)
  stop()
})

test('a list that was being read during a mark is not shown after it', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  const reads = holdReads(tasks)
  const { marks, stop } = marksOn(tasks, '2026-12-10')
  await eventually(() => reads.begun() > 0)
  await tasks.setCompleted(occurrence, true)
  reads.release()
  await eventually(() => marks.at(-1) === true)
  expect(marks).not.toContain(false)
  stop()
})

test('a refused creation keeps its task and reason and does not hold back the next task', async () => {
  const focus = fakeFocus()
  const reply = focus.respond
  focus.respond = async (operations) =>
    operations[0] && titleOf(operations[0]) === 'Отклонённая задача'
      ? operations.map((operation) => ({ id: operation.id, status: 'rejected' }))
      : reply(operations)
  const tasks = open(accountA, focus)
  const refused = await tasks.createTask({ title: 'Отклонённая задача', day: '2026-12-10' })
  const next = await tasks.createTask({ title: 'Следующая задача', day: '2026-12-10' })
  await delivered(tasks)
  expect(focus.uploads).toHaveLength(2)
  const expected = [
    { ...refused, delivery: { state: 'rejected', reason: 'refused' } },
    { ...next, delivery: { state: 'confirmed' } },
  ]
  // The checkpoint removes the synced rows Focus does not hold; the device keeps the task.
  await checkpoint(tasks, focus)
  expect(await listed(tasks)).toEqual(expected)
  await expect(tasks.setCompleted(refused.id, true)).rejects.toThrow()
  await closeLast()
  expect(await listed(open(accountA, focus))).toEqual(expected)
})

test('a refused mark keeps the local completion with its reason', async () => {
  const focus = fakeFocus()
  const reply = focus.respond
  focus.respond = async (operations) =>
    operations[0]?.op === 'patch'
      ? operations.map((operation) => ({ id: operation.id, status: 'rejected' }))
      : reply(operations)
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  await tasks.setCompleted(occurrence, true)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  expect(await listed(tasks)).toMatchObject([
    { id: occurrence, completed: true, delivery: { state: 'rejected', reason: 'refused' } },
  ])
})

test('a transaction Focus refuses as invalid data leaves the queue with that reason', async () => {
  const focus = fakeFocus()
  const reply = focus.respond
  focus.respond = async (operations) =>
    operations[0] && titleOf(operations[0]) === 'Неверная задача' ? 'invalid' : reply(operations)
  const tasks = open(accountA, focus)
  const invalid = await tasks.createTask({ title: 'Неверная задача', day: '2026-12-10' })
  const next = await tasks.createTask({ title: 'Следующая задача', day: '2026-12-10' })
  await delivered(tasks)
  expect(focus.pauses).toEqual([])
  expect(await listed(tasks)).toMatchObject([
    { id: invalid.id, delivery: { state: 'rejected', reason: 'invalid' } },
    { id: next.id, delivery: { state: 'pending' } },
  ])
})

test('a conflict keeps the confirmed and the local completion', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  // Another device has marked and unmarked the occurrence since this one last synced.
  focus.occurrences.set(occurrence, { completed: false, revision: 3 })
  await tasks.setCompleted(occurrence, true)
  await delivered(tasks)
  const conflict = {
    id: occurrence,
    completed: true,
    delivery: { state: 'conflict', confirmed: false },
  }
  expect(await listed(tasks)).toMatchObject([conflict])
  await checkpoint(tasks, focus)
  expect(await listed(tasks)).toMatchObject([conflict])
  // The lists place it by the completion this device shows, not by the synced one.
  const inList = (list: TaskList) => itemsOf(tasks, '2026-12-20', list)
  expect(await inList('completed')).toMatchObject([conflict])
  expect(await inList('all')).toEqual([])
  await expect(tasks.setCompleted(occurrence, false)).rejects.toThrow()
  await closeLast()
  expect(await listed(open(accountA, focus))).toMatchObject([conflict])
  expect(focus.occurrences.get(occurrence)).toEqual({ completed: false, revision: 3 })
})

test('a conflict with the same completion needs no choice and later marks are sent', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  focus.occurrences.set(occurrence, { completed: true, revision: 2 })
  await tasks.setCompleted(occurrence, true)
  await delivered(tasks)
  expect(await listed(tasks)).toMatchObject([{ completed: true, delivery: { state: 'confirmed' } }])
  // Before the checkpoint arrives the next mark is made on the revision the conflict reported.
  await tasks.setCompleted(occurrence, false)
  await delivered(tasks)
  expect(sentMarks(focus)).toEqual([
    [true, 1],
    [false, 2],
  ])
  expect(focus.occurrences.get(occurrence)).toEqual({ completed: false, revision: 3 })
})

test('an answer that reaches a closed space is dropped and the reopened space sends again', async () => {
  const focus = fakeFocus()
  const reply = focus.respond
  let deliverAnswer!: () => void
  const late = new Promise<void>((resolve) => (deliverAnswer = resolve))
  let first = true
  focus.respond = async (operations) => {
    if (!first) return reply(operations)
    first = false
    // Focus records the operations, but its answer arrives after the space closed.
    const outcomes = await reply(operations)
    await late
    return outcomes
  }
  const requests: Promise<unknown>[] = []
  const { authorized } = focus.ports
  focus.ports.authorized = ((request) => {
    const answer = authorized(request)
    requests.push(answer)
    return answer
  }) as TaskSyncPorts['authorized']
  const tasks = open(accountA, focus)
  const lists: TaskOccurrence[][] = []
  shownDay(tasks, '2026-12-10')((list) => lists.push(list))
  await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await eventually(() => focus.uploads.length === 1)
  // Closing does not wait for Focus.
  await closeLast()
  const seen = lists.length
  deliverAnswer()
  await Promise.all(requests)

  const release = holdAnswers(focus)
  const reopened = open(accountA, focus)
  expect(await reopened.unsentChanges()).toBe(2)
  release()
  await delivered(reopened)
  // The retry carries the same operations; Focus answers with what it stored and keeps one task.
  expect(focus.uploads).toHaveLength(2)
  expect(focus.uploads[1]).toEqual(focus.uploads[0])
  expect(focus.tasks.size).toBe(1)
  // The closed space has listed nothing since, over a whole delivery of the reopened one.
  expect(lists).toHaveLength(seen)
})

test('a space that closes before the request starts sends nothing', async () => {
  const focus = fakeFocus()
  focus.session = null
  await open(accountA, focus).createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await closeLast()
  let requests = 0
  const authorized = focus.ports.authorized
  focus.ports.authorized = async (request) => {
    requests += 1
    return authorized(request)
  }
  // The attempt has read the queue but has not asked for the session yet when the space closes.
  const reopened = open(accountA, focus)
  let close = () => {}
  const closed = new Promise<void>((resolve) => {
    close = resolve
  })
  let atRequest = () => {}
  const reached = new Promise<void>((resolve) => {
    atRequest = resolve
  })
  const file = databases.get(reopened)!
  const readQueue = file.getNextCrudTransaction.bind(file)
  file.getNextCrudTransaction = async () => {
    const transaction = await readQueue()
    atRequest()
    await closed
    return transaction
  }
  await reached
  const closing = closeLast()
  close()
  await closing
  expect(requests).toBe(0)
})

test('switching A → B → A keeps the queue of A for A and sends it after the return', async () => {
  const focus = fakeFocus()
  const a = open(accountA, focus)
  const occurrence = await synced(a, focus, { completed: false, revision: 1 })
  // Without a network the mark of A waits in the queue, which sign-out tells about.
  const reply = focus.respond
  focus.respond = async () => {
    throw new Error('No network')
  }
  await a.setCompleted(occurrence, true)
  expect(await a.unsentChanges()).toBe(1)
  await a.close()
  await expect(a.createTask({ title: 'После выхода', day: '2026-12-10' })).rejects.toThrow()
  await expect(a.setCompleted(occurrence, false)).rejects.toThrow()
  expect(() => shownDay(a, '2026-12-10')(() => {})).toThrow()

  // A may have tried to send its mark before it closed; from here on only B may send.
  focus.senders.length = 0
  focus.uploads.length = 0
  focus.respond = reply
  // An attempt of A before the sign-out reached no Focus.
  focus.senders = []
  focus.uploads = []
  focus.signIn(accountB)
  const b = open(accountB, focus)
  expect(await listed(b)).toEqual([])
  await b.createTask({ title: 'Задача B', day: '2026-12-10' })
  await delivered(b)
  expect(focus.senders).toEqual([accountB])
  expect(sentMarks(focus)).toEqual([])
  await closeLast()

  focus.signIn(accountA)
  const back = open(accountA, focus)
  expect(await listed(back)).toMatchObject([
    { id: occurrence, completed: true, delivery: { state: 'pending' } },
  ])
  await delivered(back)
  expect(focus.senders).toEqual([accountB, accountA])
  expect(sentMarks(focus)).toEqual([[true, 1]])
  expect(focus.occurrences.get(occurrence)).toEqual({ completed: true, revision: 2 })
})

test('the unsent change count tells sign-out what stays on the device until the return', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  expect(await tasks.unsentChanges()).toBe(0)
  // The session closed: a creation (task and occurrence) and a mark wait for a sign-in to A.
  focus.refreshRefused = true
  focus.expireAccess()
  await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await tasks.setCompleted(occurrence, true)
  expect(await tasks.unsentChanges()).toBe(3)
  await closeLast()
  expect(await open(accountA, focus).unsentChanges()).toBe(3)
  await closeLast()

  // A change Focus finally did not accept is not sent again, so it is not counted.
  focus.signIn(accountA)
  const reply = focus.respond
  focus.respond = async (operations) =>
    operations[0]?.op === 'patch'
      ? operations.map((operation) => ({ id: operation.id, status: 'rejected' }))
      : reply(operations)
  const back = open(accountA, focus)
  await delivered(back)
  expect(await listed(back)).toMatchObject([
    { title: 'Позвонить врачу' },
    { id: occurrence, delivery: { state: 'rejected' } },
  ])
  expect(await back.unsentChanges()).toBe(0)
})

const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

test('a task is created with its moment and a mark keeps the moment it was made', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const created = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await tasks.setCompleted(created.id, true)
  const [marked] = await listed(tasks)
  expect(marked).toMatchObject({ completed: true, completedAt: expect.stringMatching(iso) })
  await tasks.setCompleted(created.id, false)
  expect(await listed(tasks)).toMatchObject([{ completed: false, completedAt: null }])
  await delivered(tasks)
  expect(focus.created.get(created.taskId)).toEqual({
    title: 'Позвонить врачу',
    created_at: expect.stringMatching(iso),
  })
  const marks = focus.uploads.flat().filter((operation) => operation.op === 'patch')
  expect(marks.map((operation) => 'data' in operation && operation.data)).toEqual([
    { completed: true, completed_at: marked!.completedAt },
    { completed: false, completed_at: null },
  ])
})

test('a planned time shows at once, waits offline and leaves as a change of the schedule', async () => {
  const focus = fakeFocus()
  focus.session = null
  const tasks = open(accountA, focus)
  const today = nextList(tasks, '2026-12-10')
  const created = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await tasks.setPlannedTime(created.id, 9 * 60)
  expect(await today.until((list) => list[0]?.plannedTime === 540)).toMatchObject([
    { id: created.id, scheduledOn: '2026-12-10', plannedTime: 540 },
  ])
  // Changing the time again offline, and to the same time, makes a chain of one more change.
  await tasks.setPlannedTime(created.id, 10 * 60)
  await tasks.setPlannedTime(created.id, 10 * 60)
  expect(await tasks.unsentChanges()).toBe(4)
  await closeLast()

  const reopened = open(accountA, focus)
  expect(await listed(reopened)).toMatchObject([{ plannedTime: 600 }])
  focus.session = accountA
  await delivered(reopened)
  expect(sentTimes(focus)).toEqual([
    [540, 1],
    [600, 2],
  ])
  expect(focus.times.get(created.id)).toEqual({ plannedTime: 600, revision: 3 })
  await checkpoint(reopened, focus)
  await reopened.setPlannedTime(created.id, null)
  expect(await listed(reopened)).toMatchObject([
    { plannedTime: null, delivery: { state: 'pending' } },
  ])
  await delivered(reopened)
  expect(sentTimes(focus).at(-1)).toEqual([null, 3])
  await expect(reopened.setPlannedTime(created.id, 1440)).rejects.toThrow()
})

test('a day and a time leave as one change, and repeated ones offline as a chain', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  focus.session = null
  await tasks.setSchedule(task.id, { day: '2026-12-24', plannedTime: 540 })
  await tasks.setSchedule(task.id, { day: '2026-12-25', plannedTime: 540 })
  // The same schedule records nothing.
  await tasks.setSchedule(task.id, { day: '2026-12-25', plannedTime: 540 })
  await tasks.setSchedule(task.id, { day: null, plannedTime: null })
  expect(await tasks.unsentChanges()).toBe(3)
  focus.signIn(accountA)
  await delivered(tasks)
  expect(
    focus.uploads.slice(1).map(([op]) => op?.op === 'patch' && [op.data, op.expected]),
  ).toEqual([
    [{ scheduled_on: '2026-12-24', planned_time: 540 }, { schedule: 1 }],
    [{ scheduled_on: '2026-12-25' }, { schedule: 2 }],
    [{ scheduled_on: null, planned_time: null }, { schedule: 3 }],
  ])
  await checkpoint(tasks, focus)
  await detailsWhen(tasks, task.id, ({ delivery }) => delivery.state === 'confirmed')
})

test('a day chosen while another device moved the task conflicts and stays on this device', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const { revisions } = await detailsWhen(tasks, task.id, () => true)
  // «Расписание» is open here while the day of another device arrives.
  focus.scheduled.get(task.id)!.scheduled_on = '2026-12-11'
  focus.times.set(task.id, { plannedTime: 600, revision: 2 })
  await checkpoint(tasks, focus)
  await detailsWhen(tasks, task.id, (details) => details.revisions.schedule === 2)
  await tasks.setSchedule(task.id, { day: '2026-12-24', plannedTime: null }, revisions)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const conflict = { state: 'conflict', group: 'schedule' }
  expect(
    await detailsWhen(tasks, task.id, ({ deliveries }) => deliveries.schedule.state === 'conflict'),
  ).toMatchObject({ scheduledOn: '2026-12-24', plannedTime: null, delivery: conflict })
  expect(focus.scheduled.get(task.id)?.scheduled_on).toBe('2026-12-11')
  // The task is in the list of the day this device chose, not of the one Focus has.
  expect(await listOf(tasks, 'tomorrow')).toEqual([])

  // Another day over the conflict stays here too, and the same day on Focus ends the conflict.
  await tasks.setSchedule(task.id, { day: null, plannedTime: null })
  expect(await tasks.unsentChanges()).toBe(0)
  focus.scheduled.get(task.id)!.scheduled_on = null
  focus.times.set(task.id, { plannedTime: null, revision: 3 })
  await checkpoint(tasks, focus)
  await detailsWhen(tasks, task.id, ({ delivery }) => delivery.state === 'confirmed')
})

test('a time conflict keeps both times while the completion of the task is still sent', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const occurrence = await synced(tasks, focus, { completed: false, revision: 1 })
  // Another device has set another time since this one last synced.
  focus.times.set(occurrence, { plannedTime: 13 * 60, revision: 2 })
  focus.versions.set(occurrence, 2)
  await tasks.setPlannedTime(occurrence, 9 * 60)
  await delivered(tasks)
  const conflict = {
    id: occurrence,
    plannedTime: 540,
    delivery: { state: 'conflict', group: 'schedule' },
  }
  expect(await listed(tasks)).toMatchObject([conflict])
  await checkpoint(tasks, focus)
  expect(await listed(tasks)).toMatchObject([conflict])

  // The completion is another group: it is sent and applied on its own revision.
  await tasks.setCompleted(occurrence, true)
  // A later time made over the conflict is its local side and is not sent (ADR-0012).
  await tasks.setPlannedTime(occurrence, 10 * 60)
  await delivered(tasks)
  expect(sentMarks(focus)).toEqual([[true, 1]])
  expect(sentTimes(focus)).toEqual([[540, 1]])
  expect(focus.occurrences.get(occurrence)).toEqual({ completed: true, revision: 3 })
  expect(focus.times.get(occurrence)).toEqual({ plannedTime: 780, revision: 2 })
  await checkpoint(tasks, focus)
  expect(await listed(tasks)).toMatchObject([{ ...conflict, plannedTime: 600, completed: true }])
  await closeLast()
  expect(await listed(open(accountA, focus))).toMatchObject([
    { ...conflict, plannedTime: 600, completed: true },
  ])
})

/** The details of a task once they satisfy `expected`. */
function detailsWhen(
  tasks: TaskSpace,
  occurrence: string,
  expected: (details: TaskDetails) => boolean,
) {
  return new Promise<TaskDetails>((resolve, reject) => {
    const stop = tasks.watchTask(
      occurrence,
      (details) => {
        if (!details || !expected(details)) return
        stop()
        resolve(details)
      },
      reject,
    )
  })
}

test('a title and a priority show at once, wait offline and leave as changes of their groups', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  focus.session = null
  await tasks.renameTask(task.taskId, 'Позвонить врачу утром')
  await tasks.renameTask(task.taskId, 'Позвонить врачу вечером')
  // Repeating the shown value records nothing.
  await tasks.renameTask(task.taskId, ' Позвонить врачу вечером ')
  await tasks.setPriority(task.taskId, 'high')
  await tasks.setPriority(task.taskId, null)
  await tasks.setPriority(task.taskId, 'low')
  expect(await tasks.unsentChanges()).toBe(5)
  const waiting = await detailsWhen(
    tasks,
    task.id,
    ({ priority, delivery }) => priority === 'low' && delivery.state === 'signInRequired',
  )
  // Only the changed fields wait.
  expect(waiting).toMatchObject({
    title: 'Позвонить врачу вечером',
    deliveries: {
      title: { state: 'signInRequired' },
      priority: { state: 'signInRequired' },
      schedule: { state: 'confirmed' },
      completed: { state: 'confirmed' },
    },
  })

  focus.signIn(accountA)
  await delivered(tasks)
  const sent = focus.uploads.slice(1).map(([operation]) => operation)
  // Offline changes of one group go in a chain, each on the revision of the previous one.
  expect(sent.map((operation) => operation?.op === 'patch' && operation.data)).toEqual([
    { title: 'Позвонить врачу утром' },
    { title: 'Позвонить врачу вечером' },
    { priority: 'high' },
    { priority: null },
    { priority: 'low' },
  ])
  expect(sent.map((operation) => operation?.op === 'patch' && operation.expected)).toEqual([
    { title: 1 },
    { title: 2 },
    { priority: 1 },
    { priority: 4 },
    { priority: 5 },
  ])
  await checkpoint(tasks, focus)
  await detailsWhen(tasks, task.id, ({ delivery }) => delivery.state === 'confirmed')
})

test('a title conflict keeps the local title while the priority and the mark are still sent', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  // Another device renames the task and this one has not heard of it.
  focus.edited.get(task.taskId)!.title = { value: 'С другого устройства', revision: 2 }
  await tasks.renameTask(task.taskId, 'С этого устройства')
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const conflict = { state: 'conflict', group: 'title' }
  const inConflict = await detailsWhen(
    tasks,
    task.id,
    ({ delivery }) => delivery.state === 'conflict',
  )
  expect(inConflict).toMatchObject({
    title: 'С этого устройства',
    delivery: conflict,
    deliveries: { title: conflict, priority: { state: 'confirmed' } },
  })
  const [listedTask] = await listed(tasks)
  expect(listedTask).toMatchObject({ title: 'С этого устройства', delivery: conflict })

  // Later titles join the local side and stay here; the other groups go on as usual.
  await tasks.renameTask(task.taskId, 'Снова с этого')
  await tasks.renameTask(task.taskId, 'Ещё раз с этого')
  expect(await tasks.unsentChanges()).toBe(0)
  await tasks.setPriority(task.taskId, 'highest')
  await tasks.setCompleted(task.id, true)
  await delivered(tasks)
  expect(focus.edited.get(task.taskId)).toEqual({
    title: { value: 'С другого устройства', revision: 2 },
    priority: { value: 'highest', revision: 3 },
    note: { value: null, revision: 1 },
    deleted: { value: null, revision: 1 },
  })
  expect(focus.occurrences.get(task.id)?.completed).toBe(true)
  await closeLast()
  const reopened = open(accountA, focus)
  expect(await detailsWhen(reopened, task.id, () => true)).toMatchObject({
    title: 'Ещё раз с этого',
    priority: 'highest',
    completed: true,
    deliveries: { title: conflict },
  })

  // Once Focus holds the same title, there is nothing to choose.
  focus.edited.get(task.taskId)!.title = { value: 'Ещё раз с этого', revision: 4 }
  await checkpoint(reopened, focus)
  await detailsWhen(reopened, task.id, ({ deliveries }) => deliveries.title.state === 'confirmed')
})

test('a title typed while another device renamed the task conflicts instead of replacing it', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const { revisions } = await detailsWhen(tasks, task.id, () => true)
  // While the user types, the title of another device reaches this one.
  focus.edited.get(task.taskId)!.title = { value: 'С другого устройства', revision: 2 }
  await checkpoint(tasks, focus)
  await detailsWhen(tasks, task.id, (details) => details.revisions.title === 2)
  await tasks.renameTask(task.taskId, 'С этого устройства', revisions.title)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  expect(
    await detailsWhen(tasks, task.id, ({ deliveries }) => deliveries.title.state === 'conflict'),
  ).toMatchObject({ title: 'С этого устройства' })
  expect(focus.edited.get(task.taskId)!.title.value).toBe('С другого устройства')
  const kept = await database(tasks).get<{ confirmed_values: string }>(
    'SELECT confirmed_values FROM unaccepted_changes',
  )
  expect(JSON.parse(kept.confirmed_values)).toEqual({ title: 'С другого устройства' })
})

test('a title typed on over the own one saved meanwhile does not conflict with it', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  // Focus creates a task at revision 1, also while this device waits for it.
  const { revisions } = await detailsWhen(tasks, task.id, () => true)
  expect(revisions.title).toBe(1)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  await tasks.renameTask(task.taskId, 'Утром', revisions.title)
  await tasks.renameTask(task.taskId, 'Утром в 9', revisions.title)
  await delivered(tasks)
  await tasks.renameTask(task.taskId, 'Утром в 10', revisions.title)
  await delivered(tasks)
  expect(focus.edited.get(task.taskId)!.title).toEqual({ value: 'Утром в 10', revision: 4 })
})

test('notes saved one after another offline leave as a chain, the last one stays', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  focus.session = null
  const { revisions } = await detailsWhen(tasks, task.id, () => true)
  await tasks.setNote(task.taskId, 'Взять', revisions.note)
  await tasks.setNote(task.taskId, 'Взять **справку**', revisions.note)
  // A repeated save of the same text, as after a retry, sends nothing.
  await tasks.setNote(task.taskId, 'Взять **справку**', revisions.note)
  expect(await tasks.unsentChanges()).toBe(2)
  await closeLast()

  const reopened = open(accountA, focus)
  expect(await detailsWhen(reopened, task.id, () => true)).toMatchObject({
    note: 'Взять **справку**',
    deliveries: { title: { state: 'confirmed' } },
  })
  focus.signIn(accountA)
  await reopened.setNote(task.taskId, null, revisions.note)
  await delivered(reopened)
  expect(
    focus.uploads.slice(1).map(([op]) => op?.op === 'patch' && [op.data, op.expected]),
  ).toEqual([
    [{ note: 'Взять' }, { note: 1 }],
    [{ note: 'Взять **справку**' }, { note: 2 }],
    [{ note: null }, { note: 3 }],
  ])
  await checkpoint(reopened, focus)
  await detailsWhen(reopened, task.id, ({ delivery }) => delivery.state === 'confirmed')
})

test('a note written while another device changed it conflicts and stays on this device', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const { revisions } = await detailsWhen(tasks, task.id, () => true)
  focus.edited.get(task.taskId)!.note = { value: 'С телефона', revision: 2 }
  await checkpoint(tasks, focus)
  await detailsWhen(tasks, task.id, ({ note }) => note === 'С телефона')
  await tasks.setNote(task.taskId, 'С Mac', revisions.note)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const conflict = { state: 'conflict', group: 'note' }
  expect(
    await detailsWhen(tasks, task.id, ({ deliveries }) => deliveries.note.state === 'conflict'),
  ).toMatchObject({ note: 'С Mac', delivery: conflict, deliveries: { note: conflict } })
  expect(await listed(tasks)).toMatchObject([{ delivery: conflict }])
  // The user writes on: the text stays here until they can choose.
  await tasks.setNote(task.taskId, 'С Mac дальше', revisions.note)
  expect(await tasks.unsentChanges()).toBe(0)
  expect(focus.edited.get(task.taskId)!.note.value).toBe('С телефона')
  // Once Focus holds the same text, neither the details nor the list tell a conflict.
  focus.edited.get(task.taskId)!.note = { value: 'С Mac дальше', revision: 3 }
  await checkpoint(tasks, focus)
  await detailsWhen(tasks, task.id, ({ delivery }) => delivery.state === 'confirmed')
  expect(await listed(tasks)).toMatchObject([{ delivery: { state: 'confirmed' } }])
})

test('a refused creation keeps the note of its task', async () => {
  const focus = fakeFocus()
  focus.respond = async () => 'invalid'
  const tasks = open(accountA, focus)
  await tasks.saveDraft({
    title: 'Позвонить врачу',
    priority: null,
    note: 'Взять справку',
    project: null,
    labels: [],
    day: '2026-12-10',
    plannedTime: null,
    repeat: null,
    children: [],
    newChild: '',
  })
  const task = await tasks.createTaskFromDraft()
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const refused = await detailsWhen(tasks, task.id, ({ delivery }) => delivery.state === 'rejected')
  expect(refused.note).toBe('Взять справку')
  await expect(tasks.setNote(task.taskId, 'Другое')).rejects.toThrow()
  expect((await listed(tasks))[0]).not.toHaveProperty('note')
})

test('a refused title keeps the local one with its reason and leaves the mark free', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const answer = focus.respond
  focus.respond = async () => 'invalid'
  await tasks.renameTask(task.taskId, 'Не приняли')
  await delivered(tasks)
  focus.respond = answer
  const refused = await detailsWhen(tasks, task.id, ({ delivery }) => delivery.state === 'rejected')
  expect(refused).toMatchObject({
    title: 'Не приняли',
    delivery: { state: 'rejected', reason: 'invalid', group: 'title' },
    deliveries: { completed: { state: 'confirmed' } },
  })
  await tasks.setCompleted(task.id, true)
  await delivered(tasks)
  expect(focus.occurrences.get(task.id)?.completed).toBe(true)
})

/** The items of a list of the day of the tasks as they are now. */
const listOf = (tasks: TaskSpace, list: TaskList) => itemsOf(tasks, '2026-12-10', list)

test('a deletion and a restoration are sent as changes of their group in a chain', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  focus.session = null
  await tasks.deleteTask(task.taskId)
  await tasks.restoreTask(task.taskId)
  await tasks.deleteTask(task.taskId)
  expect(await tasks.unsentChanges()).toBe(3)
  const waiting = await detailsWhen(tasks, task.id, ({ deletedAt }) => deletedAt !== null)
  expect(['pending', 'signInRequired']).toContain(waiting.deliveries.deleted.state)
  expect(waiting.deliveries.title).toEqual({ state: 'confirmed' })

  focus.signIn(accountA)
  await delivered(tasks)
  const moment = expect.stringMatching(/Z$/)
  expect(
    focus.uploads.slice(1).map(([op]) => op?.op === 'patch' && [op.table, op.data, op.expected]),
  ).toEqual([
    ['tasks', { deleted_at: moment }, { deleted: 1 }],
    ['tasks', { deleted_at: null }, { deleted: 2 }],
    ['tasks', { deleted_at: moment }, { deleted: 3 }],
  ])
  await checkpoint(tasks, focus)
  await detailsWhen(
    tasks,
    task.id,
    ({ deletedAt, delivery }) => deletedAt !== null && delivery.state === 'confirmed',
  )
})

test('a deletion here and a restoration elsewhere conflict and keep the local one', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const inFocus = focus.edited.get(task.taskId)!
  // Another device deleted the task and restored it.
  inFocus.deleted = { value: null, revision: 3 }
  await tasks.deleteTask(task.taskId)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const shown = await detailsWhen(tasks, task.id, ({ delivery }) => delivery.state === 'conflict')
  expect(shown.deletedAt).not.toBeNull()
  expect(shown.delivery).toEqual({ state: 'conflict', group: 'deleted', deleted: false })
  expect(await listed(tasks)).toEqual([])
  expect(await listOf(tasks, 'deleted')).toMatchObject([{ id: task.id }])
  await expect(tasks.renameTask(task.taskId, 'Другое')).rejects.toThrow('Задача удалена.')
  // Restoring it here is what Focus holds: nothing is left to choose or to send.
  await tasks.restoreTask(task.taskId)
  expect(await tasks.unsentChanges()).toBe(0)
  expect(await listed(tasks)).toMatchObject([{ id: task.id, delivery: { state: 'confirmed' } }])

  // The other way round: restored here, deleted again elsewhere.
  await tasks.deleteTask(task.taskId)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  inFocus.deleted = { value: '2026-12-10T12:00:00.000000Z', revision: 6 }
  await tasks.restoreTask(task.taskId)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  expect(await listed(tasks)).toMatchObject([
    { id: task.id, delivery: { state: 'conflict', group: 'deleted', deleted: true } },
  ])
  expect(await listOf(tasks, 'deleted')).toEqual([])
  // The task stays usable here: its other changes are still sent.
  await tasks.setCompleted(task.id, true)
  await delivered(tasks)
  expect(focus.occurrences.get(task.id)?.completed).toBe(true)
})

test('a task deleted on two devices is no conflict', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  focus.edited.get(task.taskId)!.deleted = { value: '2026-12-10T12:00:00.000000Z', revision: 2 }
  await tasks.deleteTask(task.taskId)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  expect(await listOf(tasks, 'deleted')).toMatchObject([
    { id: task.id, delivery: { state: 'confirmed' }, deletedAt: '2026-12-10T12:00:00.000000Z' },
  ])
})

/** The changes this device keeps because Focus did not accept them. */
const keptChanges = (tasks: TaskSpace) =>
  database(tasks).getAll<{ reason: string }>('SELECT reason FROM unaccepted_changes')

/**
 * Waits until the device has looked through the conflicts it keeps for `task`, as it does after a
 * change of the tables: in the same pass it forgets one added here, which no longer matters.
 */
async function conflictsReviewed(tasks: TaskSpace, task: TaskOccurrence) {
  await database(tasks).writeTransaction(async (tx) => {
    await tx.execute(
      `INSERT INTO unaccepted_changes
         (id, row_table, row_id, field_group, reason, local_values, confirmed_values,
          confirmed_revision)
       VALUES ('settled', 'tasks', ?, 'note', 'conflict', '{"note":null}', '{"note":null}', 0)`,
      [task.taskId],
    )
    await tx.execute('UPDATE ps_data__tasks SET data = data WHERE id = ?', [task.taskId])
  })
  await eventually(
    async () =>
      !(await database(tasks).getOptional("SELECT 1 FROM unaccepted_changes WHERE id = 'settled'")),
  )
}

/** A change of one group and how two devices that made it look, for every kind of comparison. */
const sharedChanges = [
  {
    name: 'mark',
    make: (tasks: TaskSpace, task: TaskOccurrence) => tasks.setCompleted(task.id, true),
    // Another device changes the group: `same` as this one did, else to something else.
    elsewhere: (focus: FakeFocus, task: TaskOccurrence, same: boolean, revision: number) =>
      focus.occurrences.set(task.id, { completed: same, revision }),
    shown: { completed: false },
  },
  {
    name: 'title',
    make: (tasks: TaskSpace, task: TaskOccurrence) => tasks.renameTask(task.taskId, 'Общее'),
    elsewhere: (focus: FakeFocus, task: TaskOccurrence, same: boolean, revision: number) => {
      focus.edited.get(task.taskId)!.title = { value: same ? 'Общее' : 'Другое', revision }
    },
    shown: { title: 'Другое' },
  },
  {
    name: 'deletion',
    make: (tasks: TaskSpace, task: TaskOccurrence) => tasks.deleteTask(task.taskId),
    elsewhere: (focus: FakeFocus, task: TaskOccurrence, same: boolean, revision: number) => {
      focus.edited.get(task.taskId)!.deleted = {
        value: same ? '2026-12-10T12:00:00.000000Z' : null,
        revision,
      }
    },
    shown: { deletedAt: null },
  },
]

test.each(sharedChanges)(
  'the same $name made on two devices leaves no conflict for a later one',
  async ({ make, elsewhere, shown }) => {
    const focus = fakeFocus()
    const tasks = open(accountA, focus)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
    await delivered(tasks)
    await checkpoint(tasks, focus)
    elsewhere(focus, task, true, 2)
    await make(tasks, task)
    await delivered(tasks)
    // The next change here needs the revision of the answer until the checkpoint brings it.
    expect(await keptChanges(tasks)).toHaveLength(1)
    await checkpoint(tasks, focus)
    await eventually(async () => (await keptChanges(tasks)).length === 0)
    elsewhere(focus, task, false, 3)
    await checkpoint(tasks, focus)
    expect(await detailsWhen(tasks, task.id, () => true)).toMatchObject({
      ...shown,
      delivery: { state: 'confirmed' },
    })
  },
)

test.each(sharedChanges)(
  'the same $name changed elsewhere before the first checkpoint is no conflict',
  async ({ make, elsewhere, shown }) => {
    const focus = fakeFocus()
    const tasks = open(accountA, focus)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
    await delivered(tasks)
    await checkpoint(tasks, focus)
    elsewhere(focus, task, true, 2)
    await make(tasks, task)
    await delivered(tasks)
    elsewhere(focus, task, false, 3)
    await checkpoint(tasks, focus)
    expect(await detailsWhen(tasks, task.id, () => true)).toMatchObject({
      ...shown,
      delivery: { state: 'confirmed' },
    })
    await eventually(async () => (await keptChanges(tasks)).length === 0)
  },
)

test('a deletion conflict settled by restoring here does not come back', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const inFocus = focus.edited.get(task.taskId)!
  inFocus.deleted = { value: null, revision: 3 }
  await tasks.deleteTask(task.taskId)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  await detailsWhen(tasks, task.id, ({ delivery }) => delivery.state === 'conflict')
  await tasks.restoreTask(task.taskId)
  expect(await keptChanges(tasks)).toEqual([])
  // Another device deletes the task later: it is deleted here too.
  inFocus.deleted = { value: '2026-12-10T12:00:00.000000Z', revision: 4 }
  await checkpoint(tasks, focus)
  expect(await listOf(tasks, 'today')).toEqual([])
  expect(await listOf(tasks, 'deleted')).toMatchObject([
    { id: task.id, delivery: { state: 'confirmed' } },
  ])
})

test('a title that differs from the one of Focus stays a conflict, whatever Focus held before', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  const inFocus = focus.edited.get(task.taskId)!
  inFocus.title = { value: 'С телефона', revision: 2 }
  await checkpoint(tasks, focus)
  // Begun before the title of the phone came, so this device already has the revision it meets.
  await tasks.renameTask(task.taskId, 'С Mac', 1)
  await delivered(tasks)
  const inConflict = () =>
    detailsWhen(tasks, task.id, ({ deliveries }) => deliveries.title.state === 'conflict')
  // Another change makes the device look at the kept ones before the checkpoint comes.
  await tasks.setPriority(task.taskId, 'low')
  await delivered(tasks)
  await conflictsReviewed(tasks, task)
  expect(await inConflict()).toMatchObject({ title: 'С Mac' })
  await checkpoint(tasks, focus)
  inFocus.title = { value: 'Снова с телефона', revision: 4 }
  await checkpoint(tasks, focus)
  // Focus no longer holds the title it answered with, so typing it here settles nothing.
  await tasks.renameTask(task.taskId, 'С телефона')
  await checkpoint(tasks, focus)
  await conflictsReviewed(tasks, task)
  expect(await inConflict()).toMatchObject({ title: 'С телефона' })
  await closeLast()
  const reopened = open(accountA, focus)
  expect(
    await detailsWhen(reopened, task.id, ({ deliveries }) => deliveries.title.state === 'conflict'),
  ).toMatchObject({ title: 'С телефона' })
  // The title Focus holds now settles it.
  await reopened.renameTask(task.taskId, 'Снова с телефона')
  expect(await keptChanges(reopened)).toEqual([])
  expect(await reopened.unsentChanges()).toBe(0)
})

/** The table and the kind of each operation Focus received, in order. */
const received = (focus: FakeFocus) =>
  focus.uploads.map((upload) => upload.map(({ table, op }) => `${op} ${table}`))

test('undoing a creation that waits offline sends the creation and the deletion in order', async () => {
  const focus = fakeFocus()
  focus.session = null
  const tasks = open(accountA, focus)
  const added = await tasks.createTask({ title: 'Позвонить в банк', day: '2026-12-10' })
  await tasks.renameTask(added.taskId, 'Позвонить')
  await tasks.renameTask(added.taskId, 'Позвонить в банк утром')
  await tasks.undoCreation(added.taskId)
  expect(await listed(tasks)).toEqual([])
  await closeLast()

  const reopened = open(accountA, focus)
  focus.signIn(accountA)
  await delivered(reopened)
  expect(received(focus)).toEqual([
    ['put tasks', 'put task_occurrences'],
    ['patch tasks'],
    ['delete task_occurrences', 'delete tasks'],
  ])
  expect([focus.tasks.size, focus.occurrences.size]).toEqual([0, 0])
  await checkpoint(reopened, focus)
  expect(await listed(reopened)).toEqual([])
})

test('undoing a delivered creation is retried after a lost answer with the same operations', async () => {
  const focus = fakeFocus()
  const tasks = open(accountA, focus)
  const kept = await tasks.createTask({ title: 'Купить хлеб', day: '2026-12-10' })
  const added = await tasks.createTask({ title: 'Позвонить в банк', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  // Another device has changed the task; the undo does not depend on it.
  focus.occurrences.set(added.id, { completed: true, revision: 2 })
  const reply = focus.respond
  let lost = 1
  focus.respond = async (operations) => {
    const answer = await reply(operations)
    if (lost-- > 0) throw new Error('The answer is lost')
    return answer
  }
  await tasks.undoCreation(added.taskId)
  await delivered(tasks)
  const undone = [
    { id: expect.any(String), table: 'task_occurrences', op: 'delete', row_id: added.id },
    { id: expect.any(String), table: 'tasks', op: 'delete', row_id: added.taskId },
  ]
  expect(focus.uploads.slice(2)).toEqual([undone, undone])
  expect(focus.uploads[3]).toEqual(focus.uploads[2])
  await checkpoint(tasks, focus)
  expect((await listed(tasks)).map(({ id }) => id)).toEqual([kept.id])
})

test('an undone creation does not come back when Focus refuses it', async () => {
  const focus = fakeFocus()
  const { respond } = focus
  const refusing = async (operations: TaskChangeOperation[]) =>
    operations.map(({ id, op }): TaskChangeOutcome =>
      op === 'delete'
        ? { id, status: 'applied', revisions: {} }
        : { id, status: 'rejected', reason: 'invalid' },
    )
  // The refusal of the creation arrives after the undo.
  focus.session = null
  focus.respond = refusing
  const tasks = open(accountA, focus)
  const early = await tasks.createTask({ title: 'Позвонить в банк', day: '2026-12-10' })
  await tasks.undoCreation(early.taskId)
  focus.signIn(accountA)
  await delivered(tasks)
  await checkpoint(tasks, focus)
  expect(await listed(tasks)).toEqual([])

  // And before it: the device keeps the refused task until the undo.
  const refused = await tasks.createTask({ title: 'Позвонить в банк', day: '2026-12-10' })
  await delivered(tasks)
  await checkpoint(tasks, focus)
  expect(await listed(tasks)).toMatchObject([{ id: refused.id, delivery: { state: 'rejected' } }])
  focus.respond = respond
  await tasks.undoCreation(refused.taskId)
  expect(await listed(tasks)).toEqual([])
  expect(await tasks.unsentChanges()).toBe(0)
})

test.each(['before', 'after'])(
  'a task whose creation Focus refused is discarded without a trace %s the next checkpoint',
  async (moment) => {
    const focus = fakeFocus()
    const { respond } = focus
    const tasks = open(accountA, focus)
    const kept = await tasks.createTask({ title: 'Купить хлеб', day: '2026-12-10' })
    await delivered(tasks)
    await expect(tasks.discardRefused(kept.taskId)).rejects.toThrow('Сервер не отклонял')
    focus.respond = async (operations) =>
      operations.map(({ id }) => ({ id, status: 'rejected', reason: 'refused' }))
    const refused = await tasks.createTask({ title: 'Позвонить в банк', day: '2026-12-10' })
    await delivered(tasks)
    focus.respond = respond
    if (moment === 'after') await checkpoint(tasks, focus)
    expect(await listed(tasks)).toMatchObject([
      { id: kept.id },
      { id: refused.id, delivery: { state: 'rejected' } },
    ])
    const { length } = focus.uploads

    await tasks.discardRefused(refused.taskId)
    expect(await tasks.unsentChanges()).toBe(0)
    const gone = async (space: TaskSpace) => {
      expect(await listOf(space, 'today')).toMatchObject([{ id: kept.id }])
      expect(await listOf(space, 'deleted')).toEqual([])
    }
    await gone(tasks)
    expect(await database(tasks).getAll('SELECT id FROM unaccepted_changes')).toEqual([])
    // Nothing is left to discard, and nothing brings it back.
    await expect(tasks.discardRefused(refused.taskId)).rejects.toThrow('Сервер не отклонял')
    await checkpoint(tasks, focus)
    await gone(tasks)
    await closeLast()
    const reopened = open(accountA, focus)
    await gone(reopened)
    await delivered(reopened)
    expect(focus.uploads).toHaveLength(length)
  },
)

test('changes that waited behind a discarded creation do not bring it back', async () => {
  const focus = fakeFocus()
  focus.session = null
  const tasks = open(accountA, focus)
  const task = await tasks.createTask({ title: 'Позвонить в банк', day: '2026-12-10' })
  await tasks.renameTask(task.taskId, 'Позвонить в банк утром')
  // Focus refuses the creation at once and keeps the answer to the title back.
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  focus.respond = async (operations) => {
    if (operations[0]!.op === 'patch') await released
    return operations.map(({ id }) => ({ id, status: 'rejected', reason: 'refused' }))
  }
  focus.signIn(accountA)
  await eventually(() => focus.uploads.length === 2)
  await tasks.discardRefused(task.taskId)
  release()
  await delivered(tasks)
  expect(await listed(tasks)).toEqual([])
  expect(await database(tasks).getAll('SELECT id FROM unaccepted_changes')).toEqual([])
})

test('a file of the version before the registry sends its queued mark and keeps its kept changes', async () => {
  // fixtures/account-v1.sqlite was written by this package at 106b5e7 for account A: a task
  // whose mark Focus found in conflict (Focus unmarked, revision 3), a creation Focus refused
  // and a synced task marked without a session, still queued.
  await copyFile(
    new URL('./fixtures/account-v1.sqlite', import.meta.url),
    join(dir, accountA + '.sqlite'),
  )
  const focus = fakeFocus()
  const unsent = '22222222-2222-4222-8222-222222222222'
  focus.occurrences.set(unsent, { completed: false, revision: 1 })
  const release = holdAnswers(focus)
  const tasks = open(accountA, focus)
  expect(await tasks.unsentChanges()).toBe(1)
  release()
  await delivered(tasks)
  expect(focus.uploads).toEqual([
    [
      {
        id: expect.any(String),
        table: 'task_occurrences',
        op: 'patch',
        row_id: unsent,
        data: { completed: true },
        expected: { completed: 1 },
      },
    ],
  ])
  const kept = [
    {
      title: 'Конфликт отметки',
      completed: true,
      delivery: { state: 'conflict', confirmed: false },
    },
    {
      title: 'Неотправленная отметка',
      completed: true,
      delivery: { state: 'pending' },
    },
    {
      title: 'Отклонённая задача',
      completed: false,
      scheduledOn: '2026-12-10',
      delivery: { state: 'rejected', reason: 'refused' },
    },
  ]
  expect(await listed(tasks)).toMatchObject(kept)
  // The next checkpoint removes the refused creation; the device keeps it with its reason.
  focus.tasks.set('11111111-1111-4111-8111-111111111111', { title: 'Конфликт отметки' })
  focus.tasks.set('22222222-2222-4222-8222-111111111111', { title: 'Неотправленная отметка' })
  focus.occurrences.set('11111111-1111-4111-8111-222222222222', { completed: false, revision: 3 })
  for (const [occurrence, task] of [
    ['11111111-1111-4111-8111-222222222222', '11111111-1111-4111-8111-111111111111'],
    [unsent, '22222222-2222-4222-8222-111111111111'],
  ] as const)
    focus.scheduled.set(occurrence, { task_id: task, scheduled_on: '2026-12-10' })
  await checkpoint(tasks, focus)
  kept[1]!.delivery = { state: 'confirmed' }
  expect(await listed(tasks)).toMatchObject(kept)
  await closeLast()
  expect(await listed(open(accountA, focus))).toMatchObject(kept)
})

test.each(['title', 'priority', 'note', 'schedule'] as const)(
  'the last of three quick changes of the %s stays when the first one conflicts with the same value',
  async (field) => {
    const focus = fakeFocus()
    const tasks = open(accountA, focus)
    const task = await tasks.createTask({ title: 'Имя', day: '2026-12-10' })
    await delivered(tasks)
    await checkpoint(tasks, focus)
    const values = {
      title: ['Один', 'Два', 'Три'],
      priority: ['low', 'high', 'medium'],
      note: ['Один', 'Два', 'Три'],
      schedule: ['2026-12-11', '2026-12-12', '2026-12-13'],
    } as const
    const set = (step: 0 | 1 | 2) => {
      if (field === 'title') return tasks.renameTask(task.taskId, values.title[step])
      if (field === 'priority') return tasks.setPriority(task.taskId, values.priority[step])
      if (field === 'note') return tasks.setNote(task.taskId, values.note[step])
      return tasks.setSchedule(task.id, { day: values.schedule[step], plannedTime: null })
    }
    // Another device made the first change too.
    if (field === 'schedule') {
      focus.scheduled.get(task.id)!.scheduled_on = values.schedule[0]
      focus.times.set(task.id, { plannedTime: null, revision: 2 })
    } else focus.edited.get(task.taskId)![field] = { value: values[field][0], revision: 2 }
    // The third change comes after the answer to the first and before the second leaves the queue.
    const file = database(tasks)
    const next = file.getNextCrudTransaction.bind(file)
    let sendSecond = () => {}
    const second = new Promise<void>((resolve) => {
      sendSecond = resolve
    })
    let waiting = false
    const release = holdAnswers(focus)
    await set(0)
    await set(1)
    await eventually(() => focus.uploads.length === 2)
    file.getNextCrudTransaction = async () => {
      waiting = true
      await second
      return next()
    }
    release()
    await eventually(() => waiting)
    await set(2)
    sendSecond()
    await delivered(tasks)
    await checkpoint(tasks, focus)
    const shown = await detailsWhen(tasks, task.id, () => true)
    expect(field === 'schedule' ? shown.scheduledOn : shown[field]).toBe(values[field][2])
  },
)
