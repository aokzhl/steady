import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Schema } from '@powersync/common'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, describe, expect, test } from 'vitest'

import {
  taskSchema,
  type ActiveSession,
  type PeriodTasks,
  type Repeat,
  type TaskSpace,
  type TimeResult,
} from './index.ts'
import {
  isSessionAt,
  isSessionOf,
  sessionOwnerProblem,
  sessionSkipProblem,
  sessionTitle,
} from './model/time-session.ts'
import { schemaBeforePomodoroPlans } from './tooling/legacy-client.ts'
import { databases, device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, detailsOf, itemsOf, when } from './tooling/watches.ts'

// What becomes of a session with its task (#178), and of a day of a series with its work (#170).

const today = '2026-12-24' // Thursday
const minute = 60_000
const spaces = testSpaces()
let moment = 0
const clocks = {
  now: () => new Date(Date.parse(`${today}T09:00:00.000Z`) + moment),
  monotonic: () => moment,
}
const pass = (minutes: number) => (moment += minutes * minute)
afterEach(() => {
  moment = 0
})

const open = (owner = 'guest') => spaces.open(owner, clocks)
const sessionOf = (tasks: TaskSpace) =>
  when<ActiveSession | null>((...on) => tasks.watchSession(...on))
const resultsOf = (tasks: TaskSpace) =>
  when<TimeResult[]>((...on) => tasks.watchTimeResults({}, ...on))
const startOn = async (tasks: TaskSpace, occurrence: string) => {
  await tasks.startSession({ tool: 'stopwatch', occurrence })
  return (await sessionOf(tasks))!.id
}
const step = (title = 'Шаг') => ({ id: randomUUID(), title, note: null, labels: [] })

describe('the deletion of a task with the session', () => {
  test.each([
    ['guest', 'task', 'running'],
    [accountA, 'task', 'paused'],
    ['guest', 'subtask', 'paused'],
    [accountA, 'parent', 'running'],
  ] as const)('of %s, its %s, %s, asks first and leaves the time', async (owner, of, state) => {
    const tasks = open(owner)
    const task = await tasks.createTask({ title: 'Макет', day: today })
    const child = await tasks.addChild(task.taskId, { title: 'Черновик' })
    const worked = of === 'task' ? task : child
    const deleted = of === 'subtask' ? child : task
    const id = await startOn(tasks, worked.id)
    pass(5)
    if (state === 'paused') await tasks.pauseSession(id)
    const session = await sessionOf(tasks)
    expect(isSessionOf(session, deleted.taskId)).toBe(true)
    // Without a confirmation nothing changes.
    await expect(tasks.deleteTask(deleted.taskId)).rejects.toThrow(sessionOwnerProblem)
    expect(await sessionOf(tasks)).toMatchObject({ id, running: state === 'running' })
    expect(await detailsOf(tasks, deleted.id)).toMatchObject({ deletedAt: null })

    await tasks.deleteTask(deleted.taskId, { stopSession: true })
    expect(await sessionOf(tasks)).toBeNull()
    const saved = await resultsOf(tasks)
    expect(saved).toMatchObject([
      {
        owner: { task: worked.taskId, occurrence: worked.id },
        title: worked.title,
        activeSeconds: 300,
        endReason: 'stopped',
      },
    ])
    expect((await detailsOf(tasks, deleted.id))?.deletedAt).not.toBeNull()
    if (owner !== 'guest') {
      const queue = await spaces
        .databaseOf(tasks)
        .getAll<{ tx_id: number }>('SELECT tx_id FROM ps_crud ORDER BY id DESC LIMIT 2')
      expect(queue[0]!.tx_id).toBe(queue[1]!.tx_id)
    }
    // It comes back without a session, and its time was never gone.
    await tasks.restoreTask(deleted.taskId)
    expect(await sessionOf(tasks)).toBeNull()
    expect(await resultsOf(tasks)).toEqual(saved)
  })

  test('that cannot save the time leaves the task and pauses the session', async () => {
    const tasks = open()
    const task = await tasks.createTask({ title: 'Макет', day: today })
    const id = await startOn(tasks, task.id)
    pass(5)
    const database = spaces.databaseOf(tasks)
    await database.execute(
      `CREATE TRIGGER full BEFORE INSERT ON ps_data_local__time_tool_results
       BEGIN SELECT RAISE(ABORT, 'disk is full'); END`,
    )
    const remove = () => tasks.deleteTask(task.taskId, { stopSession: true })
    await expect(remove()).rejects.toThrow('disk is full')
    pass(30)
    expect(await detailsOf(tasks, task.id)).toMatchObject({ deletedAt: null })
    expect(await sessionOf(tasks)).toMatchObject({ id, unsaved: true, activeMs: 5 * minute })
    await database.execute('DROP TRIGGER full')
    await remove()
    expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 300 }])
    expect(await sessionOf(tasks)).toBeNull()
  })

  test('of any other task asks nothing and leaves the session', async () => {
    const tasks = open()
    const task = await tasks.createTask({ title: 'Макет', day: today })
    const [first, second] = [
      await tasks.addChild(task.taskId, { title: 'Черновик' }),
      await tasks.addChild(task.taskId, { title: 'Чистовик' }),
    ]
    const other = await tasks.createTask({ title: 'Письмо', day: today })
    const id = await startOn(tasks, first.id)
    const session = await sessionOf(tasks)
    for (const { taskId } of [other, second]) {
      expect(isSessionOf(session, taskId)).toBe(false)
      await tasks.deleteTask(taskId)
    }
    // Nor does a confirmation stop the session of another task.
    await tasks.restoreTask(other.taskId)
    await tasks.deleteTask(other.taskId, { stopSession: true })
    // The mark of the parent is not the one of the subtask.
    await tasks.setCompleted(task.id, true)
    expect(await sessionOf(tasks)).toMatchObject({ id, running: true })
  })
})

test('the session of a subtask is called by its path, with the title of now', async () => {
  const tasks = open()
  const task = await tasks.createTask({ title: 'Макет', day: today })
  const child = await tasks.addChild(task.taskId, { title: 'Черновик' })
  await startOn(tasks, child.id)
  const session = (await sessionOf(tasks))!
  expect(session.parent).toEqual({ task: task.taskId, occurrence: task.id, title: 'Макет' })
  expect(sessionTitle(session)).toBe('Макет › Черновик')
  await tasks.renameTask(task.taskId, 'Лендинг')
  expect(sessionTitle((await sessionOf(tasks))!)).toBe('Лендинг › Черновик')
  pass(1)
  await tasks.stopSession(session.id)
  // The history has the title of the subtask alone, as Focus keeps it.
  expect((await resultsOf(tasks)).map(sessionTitle)).toEqual(['Черновик'])
})

describe('a day of a series with work', () => {
  const calendarOf = async (tasks: TaskSpace, from: string, through = from) =>
    (
      await when<PeriodTasks>((...on) => tasks.watchPeriod({ from, through }, today, ...on))
    ).planned.map(({ id }) => id)
  const rows = (tasks: TaskSpace, database = spaces.databaseOf(tasks)) =>
    database.getAll<{ id: string }>('SELECT id FROM task_occurrences ORDER BY id')
  const tomorrow = '2026-12-25'
  const only = (days: number[]): Repeat => ({ kind: 'days', days })

  test('has its one row from the start, and the result is of it', async () => {
    const tasks = open(accountA)
    const series = await addSeries(tasks, 'Прогулка', {
      day: today,
      repeat: { kind: 'daily' },
      children: [step()],
    })
    const before = await rows(tasks)
    const child = (await detailsOf(tasks, series.id))!.children[0]!
    for (const [occurrence, count] of [
      [series.id, 1],
      [child.id, 2],
      [series.id, 2],
    ] as const) {
      const id = await startOn(tasks, occurrence)
      expect((await rows(tasks)).length - before.length).toBeLessThanOrEqual(count)
      expect(await rows(tasks)).toContainEqual({ id: occurrence })
      pass(1)
      await tasks.stopSession(id)
    }
    const owners = (await resultsOf(tasks)).map(({ owner }) => owner?.occurrence)
    expect(owners.sort()).toEqual([series.id, series.id, child.id].sort())
  })

  test.each(['task', 'subtask'] as const)(
    'stays on it for the session of a %s and for its result, and goes without both',
    async (of) => {
      const tasks = open()
      await addSeries(tasks, 'Прогулка', {
        day: today,
        repeat: { kind: 'daily' },
        children: [step()],
      })
      const [item] = await itemsOf(tasks, today, 'today')
      const [planned] = await calendarOf(tasks, tomorrow)
      const next = (await detailsOf(tasks, planned!))!
      const target = of === 'task' ? next : next.children[0]!
      const id = await startOn(tasks, target.id)
      pass(3)
      await tasks.pauseSession(id)
      // From today on only on Mondays: Friday is no day of it any more.
      await tasks.setSchedule(item!.id, { day: today, plannedTime: null, repeat: only([1]) })
      expect(await calendarOf(tasks, tomorrow)).toEqual([planned])
      expect(await sessionOf(tasks)).toMatchObject({ owner: { occurrence: target.id } })
      await tasks.stopSession(id)
      expect(await calendarOf(tasks, tomorrow)).toEqual([planned])
      expect(await calendarOf(tasks, '2026-12-26')).toEqual([])

      // One stopped at once left nothing, and its day goes with the session.
      await tasks.setSchedule(item!.id, { day: today, plannedTime: null, repeat: only([1, 6]) })
      const [saturday] = await calendarOf(tasks, '2026-12-26')
      const short = await startOn(tasks, saturday!)
      await tasks.setSchedule(item!.id, { day: today, plannedTime: null, repeat: only([1]) })
      const shown: string[][] = []
      const stop = tasks.watchPeriod(
        { from: '2026-12-26', through: '2026-12-26' },
        today,
        ({ planned: items }) => shown.push(items.map((each) => each.id)),
      )
      await expect.poll(() => shown.at(-1)).toEqual([saturday])
      await tasks.stopSession(short)
      await expect.poll(() => shown.at(-1)).toEqual([])
      stop()
    },
  )

  test('stays with its session when the task repeats another way', async () => {
    const tasks = open()
    await addSeries(tasks, 'Прогулка', { day: today, repeat: { kind: 'daily' } })
    const [item] = await itemsOf(tasks, today, 'today')
    const id = await startOn(tasks, item!.id)
    pass(2)
    const next = await tasks.setSchedule(item!.id, {
      day: today,
      plannedTime: null,
      repeat: { kind: 'weekly' },
    })
    expect(next).toBeNull()
    expect(await calendarOf(tasks, today)).toEqual([item!.id])
    expect(await sessionOf(tasks)).toMatchObject({ id, owner: { occurrence: item!.id } })
    await tasks.setCompleted(item!.id, true)
    expect(await sessionOf(tasks)).toBeNull()
    expect(await resultsOf(tasks)).toMatchObject([{ owner: { occurrence: item!.id } }])
  })

  test.each(['task', 'subtask'] as const)(
    'is kept as well when the session of a %s went to it',
    async (of) => {
      const tasks = open()
      const missed = await tasks.createTask({ title: 'Отчёт', day: '2026-12-21' })
      const child = await tasks.addChild(missed.taskId, { title: 'Черновик' })
      const id = await startOn(tasks, of === 'task' ? missed.id : child.id)
      pass(2)
      const next = await tasks.setSchedule(missed.id, {
        day: '2026-12-21',
        plannedTime: null,
        repeat: { kind: 'daily' },
      })
      expect(next?.scheduledOn).toBe(today)
      expect(
        await tasks.setSchedule(next!.id, { day: today, plannedTime: null, repeat: only([1]) }),
      ).toBeNull()
      expect(await calendarOf(tasks, today)).toEqual([next!.id])
      const working = (await sessionOf(tasks))!
      expect((working.parent ?? working.owner!).occurrence).toBe(next!.id)
      await tasks.stopSession(id)
      expect(await calendarOf(tasks, today)).toEqual([next!.id])
      expect(await resultsOf(tasks)).toMatchObject([
        { activeSeconds: 120, owner: { occurrence: working.owner!.occurrence } },
      ])
    },
  )

  test('stays for a result Focus refused, which this device keeps', async () => {
    const focus = fakeFocus()
    const mac = device('mac', focus, clocks)
    await addSeries(mac, 'Прогулка', { day: today, repeat: { kind: 'daily' } })
    await sync(mac, focus)
    const [planned] = await calendarOf(mac, tomorrow)
    const id = await startOn(mac, planned!)
    pass(3)
    focus.respond = (operations) =>
      operations.some(({ table }) => table === 'time_tool_results')
        ? operations.map((operation) =>
            operation.table === 'time_tool_results'
              ? { id: operation.id, status: 'rejected' as const, reason: 'invalid' as const }
              : focus.apply(operation),
          )
        : null
    await mac.stopSession(id)
    await sync(mac, focus)
    expect(await resultsOf(mac)).toMatchObject([{ refused: 'invalid' }])
    const [item] = await itemsOf(mac, today, 'today')
    await mac.setSchedule(item!.id, { day: today, plannedTime: null, repeat: only([1]) })
    expect(await calendarOf(mac, tomorrow)).toEqual([planned])
  })

  test('stays on another device once its result comes', async () => {
    const focus = fakeFocus()
    const mac = device('mac', focus, clocks)
    const phone = device('phone', focus, clocks)
    await addSeries(mac, 'Прогулка', { day: today, repeat: { kind: 'daily' } })
    await sync(mac, focus)
    await sync(phone, focus)
    const [planned] = await calendarOf(mac, tomorrow)
    const id = await startOn(mac, planned!)
    pass(3)
    await mac.stopSession(id)
    await sync(mac, focus)
    await sync(phone, focus)
    const [item] = await itemsOf(phone, today, 'today')
    await phone.setSchedule(item!.id, { day: today, plannedTime: null, repeat: only([1]) })
    await sync(phone, focus)
    await sync(mac, focus)
    for (const tasks of [mac, phone]) expect(await calendarOf(tasks, tomorrow)).toEqual([planned])
    expect(await rows(phone, databases.get(phone)!)).toContainEqual({ id: planned })
  })
})

test.each(['week', 'subtask'] as const)(
  'a week is not skipped while the session is of its %s',
  async (of) => {
    const tasks = open()
    for (const title of ['Уборка', 'Стирка'])
      await addSeries(tasks, title, {
        day: today,
        repeat: { kind: 'weekly' },
        children: [step()],
      })
    const [week, other] = await itemsOf(tasks, today, 'today')
    const target = of === 'week' ? week! : week!.children[0]!
    const id = await startOn(tasks, target.id)
    pass(2)
    await tasks.pauseSession(id)
    const session = await sessionOf(tasks)
    expect([isSessionAt(session, week!.id), isSessionAt(session, other!.id)]).toEqual([true, false])
    await expect(tasks.setSkipped(week!.id, true)).rejects.toThrow(sessionSkipProblem)
    expect(await detailsOf(tasks, week!.id)).toMatchObject({ skipped: false })
    await tasks.setSkipped(other!.id, true)
    await tasks.setSkipped(other!.id, false)
    expect(await sessionOf(tasks)).toEqual(session)
    await tasks.stopSession(id)
    await tasks.setSkipped(week!.id, true)
    expect(await detailsOf(tasks, week!.id)).toMatchObject({ skipped: true })
    expect(await resultsOf(tasks)).toMatchObject([{ owner: { occurrence: target.id } }])
  },
)

test('a file of an earlier version gets the index its lists read the results by', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'steady-results-index-'))
  const indexes = async (schema: Schema) => {
    const database = new PowerSyncDatabase({
      schema,
      database: {
        dbFilename: 'tasks.sqlite',
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    })
    await database.waitForReady()
    const names = await database.getAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE '%time_tool_results__occurrence'",
    )
    await database.close()
    return names.length
  }
  try {
    expect(await indexes(schemaBeforePomodoroPlans)).toBe(0)
    expect(await indexes(taskSchema)).toBe(1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
