import { afterEach, expect, test } from 'vitest'

import type { ActiveSession, TaskSpace, TimeResult } from './index.ts'
import { sessionBusyProblem, sessionOwnerProblem } from './model/time-session.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, accountB, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, detailsOf, itemsOf, when } from './tooling/watches.ts'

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
    owner: { task: task.taskId, occurrence: task.id, title: 'Отчёт' },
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
      owner: { task: task.taskId, occurrence: task.id, title: 'Отчёт за год' },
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

test('the day of a series gets its row once, before the result that is of it', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus, clocks)
  const walk = await addSeries(mac, 'Прогулка', { day: today, repeat: { kind: 'daily' } })
  for (const minutes of [1, 2]) {
    const session = await startOn(mac, walk.id)
    pass(minutes)
    await mac.stopSession(session)
  }
  await sync(mac, focus)
  const row = focus.rows.get(walk.id)
  expect(row?.values).toMatchObject({ period: 'day', source_on: today, completed: false })
  const sent = focus.received.map(({ table, row_id: id }) => [table, id === walk.id])
  expect(sent.filter(([table]) => table !== 'tasks')).toEqual([
    ['task_occurrences', true],
    ['time_tool_results', false],
    ['time_tool_results', false],
  ])
  const saved = await resultsOf(mac)
  expect(saved.map(({ refused, owner }) => [refused, owner?.occurrence])).toEqual([
    [null, walk.id],
    [null, walk.id],
  ])
  expect((await itemsOf(mac, today, 'today')).map(({ id }) => id)).toEqual([walk.id])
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
  expect(await sessionOf(tasks)).toMatchObject({ id: session, owner: { title: 'Черновик' } })
  await tasks.stopSession(session)
  expect(await resultsOf(tasks)).toMatchObject([{ owner: { title: 'Черновик' } }])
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
  expect(await sessionOf(mac)).toMatchObject({ owner: { title: 'Отчёт' } })
  await expect(mac.discardRefused(task.taskId)).rejects.toThrow(sessionOwnerProblem)
  await mac.stopSession(session)
  await sync(mac, focus)
  await mac.discardRefused(task.taskId)
  expect(await resultsOf(mac)).toMatchObject([
    { refused: 'invalid', activeSeconds: 120, owner: { title: 'Отчёт' } },
  ])
})
