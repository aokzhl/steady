import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, test, vi } from 'vitest'

import type { ActiveSession, Repeat, TaskOccurrence, TaskSpace, TimeResult } from './index.ts'
import type * as DerivedId from './model/derived-id.ts'
import { sessionBusyProblem, sessionOwnerProblem } from './model/time-session.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, accountB, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, calendarOf, detailsOf, itemsOf, when } from './tooling/watches.ts'
import { localDay } from './model/calendar-day.ts'

// The ids of occurrences this process has made: after `clear`, as after a restart, nothing tells their
// places until they are made anew.
const madeIds = vi.hoisted(() => new Set<string>())
vi.mock('./model/derived-id.ts', async (original) => {
  const real = await original<typeof DerivedId>()
  const made = (id: string) => (madeIds.add(id), id)
  return {
    ...real,
    occurrenceId: (...of: Parameters<typeof real.occurrenceId>) => made(real.occurrenceId(...of)),
    childOccurrenceId: (...of: Parameters<typeof real.childOccurrenceId>) =>
      made(real.childOccurrenceId(...of)),
    occurrencePlace: (id: string) => (madeIds.has(id) ? real.occurrencePlace(id) : null),
    childPlace: (id: string) => (madeIds.has(id) ? real.childPlace(id) : null),
  }
})

const today = '2026-12-24'
const minute = 60_000
const spaces = testSpaces()

/** The clocks of a device that the test moves. */
let moment = 0
const clocks = {
  now: () => new Date(Date.parse(`${today}T09:00:00.000Z`) + moment),
  monotonic: () => moment,
}
const pass = (minutes: number) => (moment += minutes * minute)
afterEach(() => {
  moment = 0
})

const open = (owner: string) => spaces.open(owner, clocks)
const sessionOf = (tasks: TaskSpace) =>
  when<ActiveSession | null>((...on) => tasks.watchSession(...on))
const resultsOf = (tasks: TaskSpace) =>
  when<TimeResult[]>((...on) => tasks.watchTimeResults({}, ...on))
const startOn = async (tasks: TaskSpace, occurrence: string | null) => {
  await tasks.startSession({ tool: 'stopwatch', occurrence })
  return (await sessionOf(tasks))!.id
}

test.each(['guest', accountA])('a stopwatch of %s is saved as it stops', async (owner) => {
  const tasks = open(owner)
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  const queued = await tasks.unsentChanges()
  const session = await startOn(tasks, task.id)
  pass(5)
  expect(await sessionOf(tasks)).toEqual({
    id: session,
    tool: 'stopwatch',
    owner: { task: task.taskId, occurrence: task.id },
    title: 'Отчёт',
    running: true,
    activeMs: 5 * minute,
  })
  await tasks.pauseSession(session)
  pass(25)
  expect(await sessionOf(tasks)).toMatchObject({ running: false, activeMs: 5 * minute })
  // Neither the session nor its pauses are for Focus.
  expect(await tasks.unsentChanges()).toBe(queued)
  await tasks.resumeSession(session)
  pass(2)
  await tasks.renameTask(task.taskId, 'Отчёт за год')
  await tasks.stopSession(session)
  expect(await sessionOf(tasks)).toBeNull()
  expect(await resultsOf(tasks)).toMatchObject([
    {
      session,
      owner: { task: task.taskId, occurrence: task.id },
      title: 'Отчёт за год',
      activeSeconds: 420,
      endReason: 'stopped',
    },
  ])
  expect(await detailsOf(tasks, task.id)).toMatchObject({ completed: false })
  expect(await tasks.unsentChanges()).toBe(owner === 'guest' ? 0 : queued + 2)
})

test('two quick presses start one session and save it once', async () => {
  const tasks = open('guest')
  const [task, other] = [
    await tasks.createTask({ title: 'Отчёт', day: today }),
    await tasks.createTask({ title: 'Письмо', day: today }),
  ]
  const starts = await Promise.allSettled(
    [task, task, other].map(({ id }) => tasks.startSession({ tool: 'stopwatch', occurrence: id })),
  )
  expect(starts.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'rejected'])
  expect(starts[1]).toHaveProperty('reason.message', sessionBusyProblem)
  const { id: session, owner } = (await sessionOf(tasks))!
  expect(owner?.occurrence).toBe(task.id)
  pass(1)
  await Promise.all([
    tasks.stopSession(session),
    tasks.setCompleted(task.id, true),
    tasks.stopSession(session),
    tasks.pauseSession(session),
  ])
  expect(await resultsOf(tasks)).toHaveLength(1)
  expect(await detailsOf(tasks, task.id)).toMatchObject({ completed: true })
  // A late press meant for that session does nothing to the next one.
  const next = await startOn(tasks, other.id)
  pass(1)
  await tasks.stopSession(session)
  await tasks.pauseSession(session)
  expect(await sessionOf(tasks)).toMatchObject({ id: next, running: true })
})

test('completing the owner saves its time and the mark together', async () => {
  const tasks = open(accountA)
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  const child = await tasks.addChild(task.taskId, { title: 'Черновик' })
  const other = await tasks.createTask({ title: 'Письмо', day: today })
  const session = await startOn(tasks, child.id)
  pass(3)
  // Neither another task nor the parent ends it.
  await tasks.setCompleted(other.id, true)
  await tasks.setCompleted(task.id, true)
  expect(await sessionOf(tasks)).toMatchObject({ id: session, running: true })
  await tasks.setCompleted(child.id, true)
  expect(await sessionOf(tasks)).toBeNull()
  const saved = await resultsOf(tasks)
  expect(saved).toMatchObject([
    { owner: { occurrence: child.id }, activeSeconds: 180, endReason: 'owner_completed' },
  ])
  // Both go to Focus in one transaction.
  const queue = await spaces
    .databaseOf(tasks)
    .getAll<{ table: string; tx_id: number }>(
      'SELECT json_extract(data, \'$.type\') AS "table", tx_id FROM ps_crud ORDER BY id DESC LIMIT 2',
    )
  expect(queue.map(({ table }) => table)).toEqual(['time_tool_results', 'task_occurrences'])
  expect(queue[0]!.tx_id).toBe(queue[1]!.tx_id)
  await tasks.setCompleted(child.id, false)
  expect(await resultsOf(tasks)).toEqual(saved)
})

test('a result that cannot be written leaves the session and the mark as they were', async () => {
  const tasks = open('guest')
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  const session = await startOn(tasks, task.id)
  pass(4)
  const database = spaces.databaseOf(tasks)
  await database.execute(
    `CREATE TRIGGER full BEFORE INSERT ON ps_data_local__time_tool_results
     BEGIN SELECT RAISE(ABORT, 'disk is full'); END`,
  )
  await expect(tasks.stopSession(session)).rejects.toThrow('disk is full')
  await expect(tasks.setCompleted(task.id, true)).rejects.toThrow('disk is full')
  expect(await sessionOf(tasks)).toMatchObject({ id: session, running: true })
  expect(await detailsOf(tasks, task.id)).toMatchObject({ completed: false })
  await database.execute('DROP TRIGGER full')
  pass(1)
  await tasks.stopSession(session)
  expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 300 }])
})

test('a session and its results stay in the file of their owner', async () => {
  let a = open(accountA)
  const task = await a.createTask({ title: 'Отчёт', day: today })
  const first = await startOn(a, task.id)
  pass(2)
  await a.stopSession(first)
  const session = await startOn(a, task.id)
  pass(1)
  await a.pauseSession(session)
  await a.close()
  const b = open(accountB)
  expect(await sessionOf(b)).toBeNull()
  expect(await resultsOf(b)).toEqual([])
  await startOn(b, null)

  a = open(accountA)
  pass(60)
  expect(await sessionOf(a)).toMatchObject({ id: session, running: false, activeMs: minute })
  await a.resumeSession(session)
  pass(1)
  await a.stopSession(session)
  expect((await resultsOf(a)).map(({ activeSeconds }) => activeSeconds)).toEqual([120, 120])
})

test('a running session goes on over a restart of the app', async () => {
  let tasks = open('guest')
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  const session = await startOn(tasks, task.id)
  pass(2)
  await tasks.close()
  pass(3)
  // Another process: its monotonic clock begins anew.
  tasks = spaces.open('guest', { now: clocks.now, monotonic: () => moment - 4 * minute })
  pass(1)
  expect(await sessionOf(tasks)).toMatchObject({ running: true, activeMs: 6 * minute })
  await tasks.stopSession(session)
  expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 360 }])
})

// What was done with nothing yet has no row, and Focus finally refuses a result of what it does not know.
describe.each(['day', 'week'] as const)('a result of the %s of a series', (period) => {
  const repeat: Repeat = period === 'day' ? { kind: 'daily' } : { kind: 'weekly' }
  const cases = (['task', 'subtask'] as const).flatMap((of) =>
    (['stop', 'mark'] as const).map((end) => [of, end] as const),
  )
  test.each(cases)('of a %s goes after its rows with a %s, over a restart too', async (of, end) => {
    const focus = fakeFocus()
    let mac = device('mac', focus, clocks)
    const child = { id: randomUUID(), title: 'Шаг', note: null, labels: [] }
    const series = await addSeries(mac, 'Прогулка', { day: today, repeat, children: [child] })
    const target = of === 'task' ? series : (await detailsOf(mac, series.id))!.children[0]!
    const session = await startOn(mac, target.id)
    await mac.close()
    // A mark is of an item the user sees, a stop from the shelf needs none.
    if (end === 'stop') madeIds.clear()
    mac = device('mac', focus, clocks)
    pass(2)
    if (end === 'stop') await mac.stopSession(session)
    else await mac.setCompleted(target.id, true)
    await sync(mac, focus)
    expect(await sessionOf(mac)).toBeNull()
    const saved = { owner: { task: target.taskId, occurrence: target.id }, activeSeconds: 120 }
    expect(await resultsOf(mac)).toMatchObject([{ ...saved, refused: null }])
    expect(focus.rows.get(target.id)?.values).toMatchObject({ task_id: target.taskId })
    expect(focus.rows.get(session)?.values).toMatchObject({ occurrence_id: target.id })
  })
})

test('the time outlives a task that is archived, deleted or gone for good', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus, clocks)
  const phone = device('phone', focus, clocks)
  const project = await mac.createProject({ name: 'Работа', color: null })
  const archived = await mac.createTask({ title: 'Отчёт', day: today, project: project.id })
  const deleted = await mac.createTask({ title: 'Письмо', day: today })
  const gone = await mac.createTask({ title: 'Черновик', day: today })
  const save = async (task: TaskOccurrence, meanwhile: () => Promise<unknown>) => {
    const session = await startOn(mac, task.id)
    pass(1)
    await meanwhile()
    expect(await sessionOf(mac)).toMatchObject({ title: task.title })
    await mac.stopSession(session)
  }
  await save(archived, () => mac.archiveProject(project.id))
  await save(deleted, () => mac.deleteTask(deleted.taskId))
  await save(gone, async () => {
    await sync(mac, focus)
    await sync(phone, focus)
    await phone.undoCreation(gone.taskId)
    await sync(phone, focus)
    await sync(mac, focus)
  })
  await sync(mac, focus)
  const saved = await resultsOf(mac)
  expect(saved.map(({ title, owner, refused }) => [title, owner?.task ?? null, refused])).toEqual([
    ['Черновик', null, null],
    ['Письмо', deleted.taskId, null],
    ['Отчёт', archived.taskId, null],
  ])
})

test('a mark of another device leaves the session, and its result is of the same occurrence', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus, clocks)
  const phone = device('phone', focus, clocks)
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  const session = await startOn(mac, task.id)
  await sync(mac, focus)
  await sync(phone, focus)
  await phone.setCompleted(task.id, true)
  await sync(phone, focus)
  await sync(mac, focus)
  expect(await detailsOf(mac, task.id)).toMatchObject({ completed: true })
  expect(await sessionOf(mac)).toMatchObject({ id: session, running: true })
  pass(2)
  await mac.stopSession(session)
  await sync(mac, focus)
  expect(await resultsOf(mac)).toMatchObject([
    { owner: { occurrence: task.id }, activeSeconds: 120, refused: null },
  ])
})

test('a task with the session is not taken away for good, and a deleted one keeps it', async () => {
  const tasks = open('guest')
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  const child = await tasks.addChild(task.taskId, { title: 'Черновик' })
  const session = await startOn(tasks, child.id)
  pass(2)
  for (const each of [child, task])
    await expect(tasks.undoCreation(each.taskId)).rejects.toThrow(sessionOwnerProblem)
  await tasks.deleteTask(task.taskId)
  expect(await sessionOf(tasks)).toMatchObject({ id: session, title: 'Черновик' })
  await tasks.stopSession(session)
  expect(await resultsOf(tasks)).toMatchObject([{ title: 'Черновик' }])
  // A deleted task begins no session.
  await expect(startOn(tasks, child.id)).rejects.toThrow('Задача удалена')
  expect(await sessionOf(tasks)).toBeNull()
  await tasks.undoCreation(task.taskId)
  expect(await resultsOf(tasks)).toHaveLength(1)
})

test('a refused task is discarded only without its session, and its time stays', async () => {
  const focus = fakeFocus()
  focus.respond = () => 'invalid'
  const mac = device('mac', focus, clocks)
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  const session = await startOn(mac, task.id)
  await sync(mac, focus)
  pass(2)
  expect(await sessionOf(mac)).toMatchObject({ title: 'Отчёт' })
  await expect(mac.discardRefused(task.taskId)).rejects.toThrow(sessionOwnerProblem)
  await mac.stopSession(session)
  await sync(mac, focus)
  await mac.discardRefused(task.taskId)
  expect(await resultsOf(mac)).toMatchObject([
    { refused: 'invalid', activeSeconds: 120, title: 'Отчёт' },
  ])
})

const daily = { kind: 'daily' } as const
const weekly = { kind: 'weekly' } as const
const step = () => ({ id: randomUUID(), title: 'Шаг', note: null, labels: [] })
/** What the list of all tasks shows of the only task on `day`: itself, or its subtask. */
async function listed(tasks: TaskSpace, of: 'task' | 'subtask', day = today) {
  const [item] = await itemsOf(tasks, day, 'all')
  return of === 'task' ? item! : item!.children[0]!
}

test.each([
  ['daily', 'weekly', 'task'],
  ['daily', 'weekly', 'subtask'],
  ['weekly', 'daily', 'task'],
  ['weekly', 'daily', 'subtask'],
] as const)('a session goes on with the new repeat: %s, %s, of a %s', async (from, to, of) => {
  const tasks = open('guest')
  const kinds = { daily, weekly }
  const repeat = { day: today, repeat: kinds[from], children: [step()] }
  const series = await addSeries(tasks, 'Прогулка', repeat)
  const session = await startOn(tasks, (await listed(tasks, of)).id)
  pass(2)
  const day = from === 'weekly' ? null : today
  const next = await tasks.setSchedule(series.id, { day, plannedTime: null, repeat: kinds[to] })
  expect(next).not.toBeNull()
  const shown = await listed(tasks, of)
  expect(await sessionOf(tasks)).toMatchObject({
    id: session,
    owner: { occurrence: shown.id },
    activeMs: 2 * minute,
  })
  await tasks.setCompleted(shown.id, true)
  expect(await sessionOf(tasks)).toBeNull()
  expect(await resultsOf(tasks)).toMatchObject([
    { session, owner: { task: shown.taskId, occurrence: shown.id }, activeSeconds: 120 },
  ])
})

test('a session goes on with the series a missed task becomes', async () => {
  const tasks = open('guest')
  const task = await tasks.createTask({ title: 'Отчёт', day: '2026-12-20' })
  await startOn(tasks, task.id)
  pass(1)
  await tasks.setSchedule(task.id, { day: '2026-12-20', plannedTime: null, repeat: daily })
  const shown = await listed(tasks, 'task')
  expect(shown.id).not.toBe(task.id)
  await tasks.setCompleted(shown.id, true)
  expect(await sessionOf(tasks)).toBeNull()
  expect(await resultsOf(tasks)).toMatchObject([{ owner: { occurrence: shown.id } }])
})

const day = 24 * 60
test.each([
  ['daily', day, 'task'],
  ['daily', day, 'subtask'],
  ['weekly', 7 * day, 'task'],
  ['weekly', 7 * day, 'subtask'],
] as const)(
  '%s: the current mark ends a session begun %i minutes ago, of a %s',
  async (kind, ago, of) => {
    const tasks = open(accountA)
    const repeat = kind === 'daily' ? daily : weekly
    await addSeries(tasks, 'Прогулка', { day: today, repeat, children: [step()] })
    const begun = await listed(tasks, of)
    const session = await startOn(tasks, begun.id)
    pass(1)
    await tasks.pauseSession(session)
    // The day it began on is not over: the mark of another one is not of this session.
    if (kind === 'daily') {
      const { planned } = await calendarOf(tasks, '2026-12-26', '2026-12-26', today)
      const ahead = of === 'task' ? planned[0]! : planned[0]!.children[0]!
      await tasks.setCompleted(ahead.id, true)
      expect(await sessionOf(tasks)).toMatchObject({ id: session })
      await tasks.setCompleted(ahead.id, false)
    }
    pass(ago)
    const shown = await listed(tasks, of, localDay(clocks.now()))
    expect(shown.id).not.toBe(begun.id)
    await tasks.setCompleted(shown.id, true)
    expect(await sessionOf(tasks)).toBeNull()
    expect(await resultsOf(tasks)).toMatchObject([
      { session, owner: { occurrence: begun.id }, endReason: 'owner_completed', activeSeconds: 60 },
    ])
    expect(await detailsOf(tasks, begun.id)).toMatchObject({ completed: false })
    expect(await detailsOf(tasks, shown.id)).toMatchObject({ completed: true })
  },
)

test('the time of a task undone on another device leaves without it', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus, clocks)
  const phone = device('phone', focus, clocks)
  const task = await phone.createTask({ title: 'Отчёт', day: today })
  await sync(phone, focus)
  await sync(mac, focus)
  const session = await startOn(mac, task.id)
  pass(10)
  await phone.undoCreation(task.taskId)
  await sync(phone, focus)
  // This device does not know it yet, and the first answer to the second try is lost.
  let tries = 0
  focus.respond = ([operation]) => {
    if (operation?.table !== 'time_tool_results' || (tries += 1) !== 2) return null
    focus.apply(operation)
    throw new Error('connection lost')
  }
  await mac.stopSession(session)
  await sync(mac, focus)
  await sync(phone, focus)
  const left = { session, owner: null, title: 'Отчёт', activeSeconds: 600, refused: null }
  expect(await resultsOf(mac)).toMatchObject([left])
  expect(await resultsOf(phone)).toMatchObject([left])
})
