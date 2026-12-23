import { afterEach, describe, expect, test } from 'vitest'

import type { ActiveSession, PomodoroSettings, TaskSpace, TimeResult } from './index.ts'
import {
  defaultPlan,
  sessionActions,
  sessionBusyProblem,
  sessionStatus,
} from './model/time-session.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { detailsOf, when } from './tooling/watches.ts'

// How a session outlives the app and the failures of its file (#175), and a pomodoro in a space (#173).

const today = '2026-12-24'
const second = 1000
const minute = 60 * second
const spaces = testSpaces()

/** The clocks of a device and its timers, all of which the test moves. */
let moment = 0
let timers: { at: number; run: () => void }[] = []
const ports = {
  now: () => new Date(Date.parse(`${today}T09:00:00.000Z`) + moment),
  monotonic: () => moment,
  after(ms: number, run: () => void) {
    const timer = { at: moment + ms, run }
    timers.push(timer)
    return () => void (timers = timers.filter((each) => each !== timer))
  },
}
afterEach(() => {
  moment = 0
  timers = []
})

const sessionOf = (tasks: TaskSpace) =>
  when<ActiveSession | null>((...on) => tasks.watchSession(...on))
const resultsOf = (tasks: TaskSpace) =>
  when<TimeResult[]>((...on) => tasks.watchTimeResults({}, ...on))
const settingsOf = (tasks: TaskSpace) =>
  when<PomodoroSettings>((...on) => tasks.watchPomodoroSettings(...on))

/**
 * Lets the time pass. A long one is as if the Mac was busy: the first timer comes two seconds before the
 * end of it, and the next ones at their moments.
 */
async function pass(tasks: TaskSpace, ms: number) {
  const end = moment + ms
  for (;;) {
    const [next] = timers.toSorted((a, b) => a.at - b.at)
    if (!next || next.at > end) break
    moment = Math.max(next.at, end - 2 * second)
    timers = timers.filter((each) => each !== next)
    next.run()
    await sessionOf(tasks)
    // It waits for what the timer began.
    await tasks.saveSession().catch(() => {})
  }
  moment = end
}
const open = (owner = 'guest', more = {}) => spaces.open(owner, { ...ports, ...more })
const start = async (tasks: TaskSpace, tool: 'stopwatch' | 'pomodoro', occurrence?: string) => {
  await tasks.startSession({ tool, occurrence: occurrence ?? null })
  return (await sessionOf(tasks))!.id
}
/** Makes the file take no more of the session, or of the results. */
async function fail(tasks: TaskSpace, table: 'time_session' | 'time_tool_results') {
  const database = spaces.databaseOf(tasks)
  const change = table === 'time_session' ? ['INSERT', 'UPDATE', 'DELETE'] : ['INSERT']
  for (const each of change)
    await database.execute(
      `CREATE TRIGGER full_${each} BEFORE ${each} ON ps_data_local__${table}
       BEGIN SELECT RAISE(ABORT, 'disk is full'); END`,
    )
  return async () => {
    for (const each of change) await database.execute(`DROP TRIGGER full_${each}`)
  }
}

describe('after the app is gone', () => {
  test.each(['guest', accountA])(
    'without a pause, the session of %s is on one from its last checkpoint',
    async (owner) => {
      let tasks = open(owner)
      const session = await start(tasks, 'stopwatch')
      await pass(tasks, 2 * minute)
      await pass(tasks, 900)
      await tasks.close()
      moment += 60 * minute
      // Another process: its monotonic clock begins anew.
      const began = moment
      tasks = open(owner, { monotonic: () => moment - began })
      const back = (await sessionOf(tasks))!
      expect(back).toMatchObject({ id: session, running: false, activeMs: 2 * minute })
      expect(timers).toEqual([])
      await tasks.resumeSession(session)
      await pass(tasks, minute)
      await tasks.stopSession(session)
      expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 180 }])
    },
  )

  test('with a pause as it quits, nothing is lost', async () => {
    let tasks = open()
    const session = await start(tasks, 'stopwatch')
    await pass(tasks, 900)
    await tasks.suspendSession()
    await tasks.suspendSession()
    await tasks.close()
    tasks = open()
    expect(await sessionOf(tasks)).toMatchObject({ id: session, running: false, activeMs: 900 })
  })

  test('a pomodoro keeps its stage, its interval, the rest of an early break and the count', async () => {
    let tasks = open()
    const session = await start(tasks, 'pomodoro')
    await pass(tasks, 25 * minute)
    await tasks.changeSession(session, 'startBreak')
    await pass(tasks, 5 * minute)
    await tasks.changeSession(session, 'startNextInterval')
    await pass(tasks, 10 * minute)
    await tasks.changeSession(session, 'takeBreak')
    await pass(tasks, 2 * minute)
    await tasks.close()
    moment += 60 * minute
    tasks = open()
    expect(await sessionOf(tasks)).toMatchObject({
      running: false,
      pomodoro: { stage: 'shortBreak', interval: 2, leftMs: 3 * minute },
    })
    expect((await settingsOf(tasks)).cycle).toBe(1)
    await tasks.changeSession(session, 'backToWork')
    expect(await sessionOf(tasks)).toMatchObject({
      running: true,
      pomodoro: { stage: 'work', interval: 2, leftMs: 15 * minute },
    })
  })

  test('on the phone it goes on, and a pause of the user stays', async () => {
    let tasks = open('guest', { overRestart: 'goOn' })
    const session = await start(tasks, 'pomodoro')
    await pass(tasks, 10 * minute)
    await tasks.close()
    moment += 30 * minute
    tasks = open('guest', { overRestart: 'goOn' })
    // The interval ended at its own end, 25 minutes long.
    expect(await sessionOf(tasks)).toMatchObject({
      running: false,
      activeMs: 25 * minute,
      pomodoro: { stage: 'shortBreak', waiting: true },
    })
    expect((await settingsOf(tasks)).cycle).toBe(1)
    await tasks.stopSession(session)
    const other = await start(tasks, 'stopwatch')
    await pass(tasks, minute)
    await tasks.close()
    moment += minute
    tasks = open('guest', { overRestart: 'goOn' })
    expect(await sessionOf(tasks)).toMatchObject({ running: true, activeMs: 2 * minute })
    await tasks.pauseSession(other)
    await tasks.close()
    moment += minute
    tasks = open('guest', { overRestart: 'goOn' })
    expect(await sessionOf(tasks)).toMatchObject({ running: false, activeMs: 2 * minute })
  })
})

test('the pause of a sleep is of the moment it was told, not of the one it was written at', async () => {
  const tasks = open()
  const session = await start(tasks, 'stopwatch')
  await pass(tasks, minute)
  const suspended = tasks.suspendSession()
  // The Mac slept before the file answered.
  moment += 60 * minute
  await suspended
  expect(await sessionOf(tasks)).toMatchObject({ running: false, activeMs: minute })
  await tasks.stopSession(session)
  expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 60 }])
})

test('a checkpoint is written each second of a running session alone', async () => {
  const tasks = open()
  const checkpoint = async () =>
    (await spaces.databaseOf(tasks).getAll<{ checkpoint_at: string }>('SELECT * FROM time_session'))
      .map(({ checkpoint_at }) => checkpoint_at.slice(14))
      .at(0)
  expect(timers).toEqual([])
  const told: unknown[] = []
  const stop = tasks.watchSession((session) => told.push(session?.running))
  const session = await start(tasks, 'stopwatch')
  for (const ms of [1000, 1000, 1000, 500]) await pass(tasks, ms)
  expect(await checkpoint()).toBe('00:03.000Z')
  expect(timers).toHaveLength(1)
  await tasks.pauseSession(session)
  expect(timers).toEqual([])
  await tasks.resumeSession(session)
  await tasks.stopSession(session)
  expect(timers).toEqual([])
  await expect.poll(() => told.at(-1)).toBe(undefined)
  stop()
  // The seconds alone tell nothing.
  expect(told.length).toBeLessThanOrEqual(5)
})

describe('when the file takes no more', () => {
  test('the session is on a pause with its time, and is written once it can be', async () => {
    let tasks = open()
    const session = await start(tasks, 'stopwatch')
    await pass(tasks, 5 * minute)
    const repair = await fail(tasks, 'time_session')
    await pass(tasks, 2 * second)
    const halted = { id: session, running: false, activeMs: 5 * minute + second, unsaved: true }
    expect(await sessionOf(tasks)).toMatchObject(halted)
    expect(timers).toEqual([])
    // Neither time nor the commands that fail change what is kept.
    moment += 10 * minute
    await expect(tasks.saveSession()).rejects.toThrow('disk is full')
    await expect(tasks.resumeSession(session)).rejects.toThrow('disk is full')
    await expect(tasks.stopSession(session)).rejects.toThrow('disk is full')
    expect(await sessionOf(tasks)).toMatchObject(halted)
    await expect(start(tasks, 'pomodoro')).rejects.toThrow(sessionBusyProblem)
    await repair()
    await tasks.saveSession()
    expect(await sessionOf(tasks)).toMatchObject({ ...halted, unsaved: false })
    await tasks.close()
    tasks = open()
    expect(await sessionOf(tasks)).toMatchObject({ ...halted, unsaved: false })
  })

  test('late, as when it is locked, the work until then stays, or until the user asked for more', async () => {
    const tasks = open()
    const session = await start(tasks, 'stopwatch')
    const repair = await fail(tasks, 'time_session')
    /** The next checkpoint fails half a minute after it began. */
    const failLate = async (meanwhile: () => unknown) => {
      moment += second
      timers.splice(0)[0]!.run()
      await meanwhile()
      moment += 30 * second
      await expect.poll(async () => (await sessionOf(tasks))?.unsaved).toBe(true)
    }
    await failLate(() => {})
    expect(await sessionOf(tasks)).toMatchObject({ running: false, activeMs: 31 * second })
    await repair()
    await tasks.resumeSession(session)
    const again = await fail(tasks, 'time_session')
    let asleep: Promise<unknown> = Promise.resolve()
    await failLate(() => {
      moment += 2 * second
      asleep = tasks.suspendSession()
    })
    await asleep
    expect(await sessionOf(tasks)).toMatchObject({ running: false, activeMs: 34 * second })
    await again()
  })

  test('a stop or a mark leaves the session and its task as they were, and the next one saves both', async () => {
    const tasks = open()
    const task = await tasks.createTask({ title: 'Отчёт', day: today })
    const session = await start(tasks, 'stopwatch', task.id)
    await pass(tasks, 4 * minute)
    const repair = await fail(tasks, 'time_tool_results')
    await expect(tasks.stopSession(session)).rejects.toThrow('disk is full')
    moment += minute
    await expect(tasks.setCompleted(task.id, true)).rejects.toThrow('disk is full')
    const halted = { id: session, running: false, activeMs: 4 * minute, unsaved: true }
    expect(await sessionOf(tasks)).toMatchObject(halted)
    expect(await detailsOf(tasks, task.id)).toMatchObject({ completed: false })
    await repair()
    // Without «Повторить»: the mark writes what was kept.
    await tasks.setCompleted(task.id, true)
    expect(await sessionOf(tasks)).toBeNull()
    expect(await detailsOf(tasks, task.id)).toMatchObject({ completed: true })
    expect(await resultsOf(tasks)).toMatchObject([
      { activeSeconds: 240, endReason: 'owner_completed' },
    ])
  })

  test.each(['saveSession', 'stop', 'pause', 'mark'] as const)(
    'as the last interval ends, its work is written once by «%s»',
    async (next) => {
      const tasks = open()
      const task = await tasks.createTask({ title: 'Отчёт', day: today })
      await spaces
        .databaseOf(tasks)
        .execute("INSERT INTO pomodoro_settings (id, intervals) VALUES ('settings', 1)")
      const session = await start(tasks, 'pomodoro', task.id)
      const repair = await fail(tasks, 'time_tool_results')
      await pass(tasks, 30 * minute)
      const ended = (await sessionOf(tasks))!
      expect(ended).toMatchObject({ unsaved: true, activeMs: 25 * minute, pomodoro: { leftMs: 0 } })
      expect(sessionActions(ended)).toEqual(['stop'])
      await repair()
      await Promise.all([
        next === 'saveSession'
          ? tasks.saveSession()
          : next === 'mark'
            ? tasks.setCompleted(task.id, true)
            : tasks.changeSession(session, next),
        tasks.stopSession(session),
      ])
      expect(await sessionOf(tasks)).toBeNull()
      expect(await resultsOf(tasks)).toMatchObject([
        { activeSeconds: 1500, fullPomodoros: 1, endReason: 'finished' },
      ])
      expect((await settingsOf(tasks)).cycle).toBe(1)
      expect(await detailsOf(tasks, task.id)).toMatchObject({ completed: next === 'mark' })
    },
  )

  test('an interval that ended in the middle counts as well', async () => {
    const tasks = open()
    const session = await start(tasks, 'pomodoro')
    await pass(tasks, 24 * minute)
    const repair = await fail(tasks, 'time_session')
    await pass(tasks, 3 * minute)
    const waits = (await sessionOf(tasks))!
    expect(waits).toMatchObject({ unsaved: true, activeMs: 25 * minute })
    expect(sessionStatus(waits)).toBe('Короткий отдых')
    await repair()
    await tasks.changeSession(session, 'startBreak')
    expect(await sessionOf(tasks)).toMatchObject({ unsaved: false, running: true })
    expect((await settingsOf(tasks)).cycle).toBe(1)
  })
})

test('a session handed to another occurrence keeps it over a checkpoint and a failure', async () => {
  const tasks = open()
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  const session = await start(tasks, 'stopwatch', task.id)
  await pass(tasks, minute)
  // The day it repeats from is over, so the lists go on with the occurrence of today.
  const next = await tasks.setSchedule(
    task.id,
    { day: '2026-12-21', plannedTime: null, repeat: { kind: 'daily' } },
    {},
  )
  expect(next).not.toBeNull()
  await expect.poll(async () => (await sessionOf(tasks))?.owner?.occurrence).toBe(next!.id)
  const repair = await fail(tasks, 'time_session')
  await pass(tasks, second)
  await repair()
  await tasks.stopSession(session)
  expect(await resultsOf(tasks)).toMatchObject([
    { owner: { occurrence: next!.id }, activeSeconds: 61 },
  ])
})

test('a pomodoro goes by the settings of its space, ends by itself and is saved with them', async () => {
  let tasks = open(accountA)
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  expect(await settingsOf(tasks)).toEqual({ plan: defaultPlan, cycle: 0 })
  const session = await start(tasks, 'pomodoro', task.id)
  expect(await sessionOf(tasks)).toMatchObject({
    tool: 'pomodoro',
    title: 'Отчёт',
    pomodoro: { stage: 'work', interval: 1, plan: defaultPlan, leftMs: 25 * minute, last: false },
  })
  expect(tasks.stageEnds(5)).toMatchObject([{ stage: 'work', next: 'shortBreak', goesOn: false }])
  await pass(tasks, 40 * minute)
  expect(await sessionOf(tasks)).toMatchObject({
    running: false,
    activeMs: 25 * minute,
    pomodoro: { stage: 'shortBreak', waiting: true, leftMs: 5 * minute },
  })
  await expect(start(tasks, 'stopwatch')).rejects.toThrow(sessionBusyProblem)
  await tasks.stopSession(session)
  await tasks.close()
  tasks = open(accountA)
  expect(await resultsOf(tasks)).toMatchObject([
    {
      tool: 'pomodoro',
      plan: defaultPlan,
      fullPomodoros: 1,
      activeSeconds: 1500,
      endReason: 'stopped',
    },
  ])
  expect(await detailsOf(tasks, task.id)).toMatchObject({ completed: false })
  // The count goes on over sessions and restarts, until it is begun anew.
  expect((await settingsOf(tasks)).cycle).toBe(1)
  await start(tasks, 'pomodoro')
  await pass(tasks, 25 * minute)
  expect((await settingsOf(tasks)).cycle).toBe(2)
  await tasks.resetCycle()
  expect((await settingsOf(tasks)).cycle).toBe(0)
  expect(await sessionOf(tasks)).toMatchObject({ pomodoro: { stage: 'shortBreak', waiting: true } })
})

test('a stop at the end of the interval saves it once', async () => {
  const tasks = open()
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  const session = await start(tasks, 'pomodoro', task.id)
  moment = 25 * minute
  const [timer] = timers.splice(0)
  timer!.run()
  await Promise.all([
    tasks.stopSession(session),
    tasks.setCompleted(task.id, true),
    tasks.stopSession(session),
  ])
  expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 1500, fullPomodoros: 1 }])
  expect(await detailsOf(tasks, task.id)).toMatchObject({ completed: true })
  expect(await sessionOf(tasks)).toBeNull()
})
