import { afterEach, describe, expect, test } from 'vitest'

import type { ActiveSession, PomodoroSettings, TaskSpace, TimeResult } from './index.ts'
import {
  defaultPlan,
  sessionActions,
  sessionBusyProblem,
  sessionStatus,
} from './model/time-session.ts'
import { databases, device, fakeFocus, sync } from './tooling/test-devices.ts'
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

  test.each(['suspendSession', 'checkpointSession'] as const)(
    'the snapshot goes to the file with «%s» as well, before the phone ends the app',
    async (last) => {
      let tasks = open('guest', { overRestart: 'goOn' })
      const session = await start(tasks, 'stopwatch')
      await pass(tasks, 10 * minute)
      const repair = await fail(tasks, 'time_session')
      await expect(tasks.pauseSession(session)).rejects.toThrow('disk is full')
      await expect(tasks[last]()).rejects.toThrow('disk is full')
      await repair()
      await tasks[last]()
      expect(await sessionOf(tasks)).toMatchObject({ unsaved: false, running: false })
      await tasks.close()
      moment += 600 * minute
      tasks = open('guest', { overRestart: 'goOn' })
      expect(await sessionOf(tasks)).toMatchObject({ running: false, activeMs: 10 * minute })
    },
  )

  test('the last interval that ended meanwhile is saved as the app quits', async () => {
    let tasks = open()
    await spaces
      .databaseOf(tasks)
      .execute("INSERT INTO pomodoro_settings (id, intervals) VALUES ('settings', 1)")
    await start(tasks, 'pomodoro')
    const repair = await fail(tasks, 'time_tool_results')
    await pass(tasks, 30 * minute)
    expect(await sessionOf(tasks)).toMatchObject({ unsaved: true })
    await repair()
    await tasks.suspendSession()
    await tasks.close()
    tasks = open()
    expect(await sessionOf(tasks)).toBeNull()
    expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 1500, fullPomodoros: 1 }])
    expect((await settingsOf(tasks)).cycle).toBe(1)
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
      asleep = tasks.suspendSession().catch(() => {})
    })
    await asleep
    expect(await sessionOf(tasks)).toMatchObject({ running: false, activeMs: 34 * second })
    await again()
    // The mark of another task is nothing of the session.
    await tasks.resumeSession(session)
    const other = await tasks.createTask({ title: 'Письмо', day: today })
    const third = await fail(tasks, 'time_session')
    let marked: Promise<unknown> = Promise.resolve()
    await failLate(() => {
      marked = tasks.setCompleted(other.id, true)
    })
    await marked
    expect(await sessionOf(tasks)).toMatchObject({ running: false, activeMs: 65 * second })
    expect(await detailsOf(tasks, other.id)).toMatchObject({ completed: true })
    await third()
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

test('a phone whose clock is put back keeps the work it had', async () => {
  const tasks = open('guest', { overRestart: 'goOn', monotonic: undefined })
  const session = await start(tasks, 'stopwatch')
  await pass(tasks, 10 * minute)
  await tasks.checkpointSession()
  moment -= 120 * minute
  await tasks.checkpointSession()
  timers = []
  moment += 5 * minute
  await tasks.stopSession(session)
  expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 900 }])
})

describe('the absence on a phone whose clock was moved during the session', () => {
  const hours = (count: number) => count * 60 * minute
  /** Ten minutes with the clock moved in them, and five without the app; the device may start anew. */
  async function away({
    moved,
    monotonic,
    uptime,
  }: {
    moved: number
    monotonic: boolean
    uptime?: number
  }) {
    let shift = 0
    let steady = () => moment + hours(1)
    const clocks = () => ({
      overRestart: 'goOn',
      now: () => new Date(ports.now().getTime() + shift),
      monotonic: monotonic ? () => steady() : undefined,
    })
    let tasks = open('guest', clocks())
    const session = await start(tasks, 'stopwatch')
    await pass(tasks, 5 * minute)
    await tasks.checkpointSession()
    shift = moved
    await tasks.checkpointSession()
    // A clock put ahead is time for a phone without another one, which nothing can tell apart.
    const counted = (await sessionOf(tasks))!.activeMs
    await pass(tasks, 5 * minute)
    await tasks.checkpointSession()
    await tasks.close()
    timers = []
    moment += 5 * minute
    if (uptime !== undefined) {
      const began = moment - uptime
      steady = () => moment - began
    }
    tasks = open('guest', clocks())
    await pass(tasks, minute)
    await tasks.stopSession(session)
    const [result] = await resultsOf(tasks)
    return (result!.activeSeconds * second - (counted - 5 * minute)) / minute
  }

  test.each([
    { moved: hours(2), monotonic: true },
    { moved: hours(-2), monotonic: true },
    // Started anew, the monotonic clock is behind, and the one of the device tells the absence.
    { moved: hours(2), monotonic: true, uptime: minute },
    { moved: hours(-2), monotonic: false },
    { moved: hours(2), monotonic: false },
  ])('is counted as it was: %o', async (how) => {
    expect(await away(how)).toBe(16)
  })

  test('is still counted for a session of an earlier version', async () => {
    let tasks = open('guest', { overRestart: 'goOn' })
    const session = await start(tasks, 'stopwatch')
    await pass(tasks, 10 * minute)
    await tasks.checkpointSession()
    await spaces.databaseOf(tasks).execute('UPDATE time_session SET clock = NULL')
    await tasks.close()
    timers = []
    moment += 5 * minute
    tasks = open('guest', { overRestart: 'goOn' })
    await tasks.stopSession(session)
    expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 900 }])
  })
})

test('an interval that is over counts before a new session and before a reset of the cycle', async () => {
  const tasks = open()
  await spaces
    .databaseOf(tasks)
    .execute("INSERT INTO pomodoro_settings (id, intervals) VALUES ('settings', 1)")
  // No timer has told its end, as on a phone in the background.
  await start(tasks, 'pomodoro')
  moment += 26 * minute
  const next = await start(tasks, 'stopwatch')
  expect(await sessionOf(tasks)).toMatchObject({ tool: 'stopwatch', activeMs: 0 })
  expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 1500, endReason: 'finished' }])
  expect((await settingsOf(tasks)).cycle).toBe(1)
  await tasks.stopSession(next)
  await start(tasks, 'pomodoro')
  moment += 26 * minute
  await tasks.resetCycle()
  expect((await settingsOf(tasks)).cycle).toBe(0)
  await tasks.checkpointSession()
  expect((await settingsOf(tasks)).cycle).toBe(0)
  expect(await resultsOf(tasks)).toHaveLength(2)
})

test('Auto Next waits once the task is done elsewhere or deleted, and the watch tells it', async () => {
  const focus = fakeFocus()
  const clocks = { now: ports.now, monotonic: ports.monotonic, after: ports.after }
  const mac = device('mac', focus, clocks)
  const phone = device('phone', focus, clocks)
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  await sync(mac, focus)
  await sync(phone, focus)
  await databases
    .get(mac)!
    .execute("INSERT INTO pomodoro_settings (id, auto_break, auto_next) VALUES ('settings', 1, 1)")
  let told = 0
  let ends: (string | null)[] = []
  const stop = mac.watchSession(() => {
    told += 1
    ends = mac.stageEnds(3).map(({ next }) => next)
  })
  const goesOn = ['shortBreak', 'work', 'shortBreak']
  const waits = ['shortBreak', 'work']
  const session = await start(mac, 'pomodoro', task.id)
  await expect.poll(() => ends).toEqual(goesOn)
  // Neither the seconds nor another task tell anything.
  const before = told
  for (let count = 0; count < 3; count += 1) await pass(mac, second)
  await mac.createTask({ title: 'Письмо', day: today })
  await detailsOf(mac, task.id)
  expect(told).toBe(before)

  await phone.setCompleted(task.id, true)
  await sync(phone, focus)
  await sync(mac, focus)
  await expect.poll(() => ends).toEqual(waits)
  await phone.setCompleted(task.id, false)
  await sync(phone, focus)
  await sync(mac, focus)
  await expect.poll(() => ends).toEqual(goesOn)
  // Here it is not deleted without the session.
  const elsewhere = async (change: Promise<void>) => {
    await change
    await sync(phone, focus)
    await sync(mac, focus)
  }
  await elsewhere(phone.deleteTask(task.taskId))
  await expect.poll(() => ends).toEqual(waits)
  await elsewhere(phone.restoreTask(task.taskId))
  await expect.poll(() => ends).toEqual(goesOn)

  // The last full pomodoro of the cycle makes the next break the long one, and a reset does not.
  await databases.get(mac)!.execute('UPDATE pomodoro_settings SET cycle = 3')
  await mac.resetCycle()
  const reset = told
  await pass(mac, 25 * minute)
  await expect.poll(() => told).toBeGreaterThan(reset)
  const counted = told
  await mac.resetCycle()
  await expect.poll(() => told).toBeGreaterThan(counted)

  await elsewhere(phone.deleteTask(task.taskId))
  await pass(mac, 60 * minute)
  expect(await sessionOf(mac)).toMatchObject({
    running: false,
    activeMs: 25 * minute,
    pomodoro: { stage: 'work', waiting: true, interval: 2 },
  })
  await mac.stopSession(session)
  expect(await resultsOf(mac)).toMatchObject([{ activeSeconds: 1500, fullPomodoros: 1 }])
  stop()
})

test('what is left is changed in the file at once, and the next change begins with the last one', async () => {
  let tasks = open()
  const session = await start(tasks, 'pomodoro')
  await pass(tasks, 5 * minute)
  expect(await sessionOf(tasks)).toMatchObject({ pomodoro: { adjustment: 5 } })
  await expect(tasks.adjustSession(session, 21)).rejects.toThrow('до 20')
  await expect(tasks.adjustSession(session, 0.5)).rejects.toThrow('до 20')
  await expect(tasks.adjustSession(session, 0)).rejects.toThrow('до 20')
  await Promise.all([tasks.adjustSession(session, 7), tasks.adjustSession(session, 7)])
  const changed = { running: true, pomodoro: { stage: 'work', leftMs: 34 * minute, adjustment: 7 } }
  expect(await sessionOf(tasks)).toMatchObject(changed)
  expect(tasks.stageEnds(1)).toMatchObject([{ at: ports.now().getTime() + 34 * minute }])
  expect((await settingsOf(tasks)).plan).toEqual(defaultPlan)
  const repair = await fail(tasks, 'time_session')
  await expect(tasks.adjustSession(session, -3)).rejects.toThrow('disk is full')
  expect(await sessionOf(tasks)).toMatchObject({
    unsaved: true,
    pomodoro: { leftMs: 34 * minute, adjustment: 7 },
  })
  await repair()
  await tasks.adjustSession(session, -20)
  await tasks.adjustSession('nobody', 9)
  await tasks.close()
  tasks = open()
  expect(await sessionOf(tasks)).toMatchObject({
    running: false,
    // The app has not been closed.
    pomodoro: { leftMs: 14 * minute, adjustment: -20 },
  })
  // What changed nothing is not offered: of a break, or of the stopwatch.
  await tasks.changeSession(session, 'takeBreak')
  await tasks.adjustSession(session, 3)
  await tasks.changeSession(session, 'backToWork')
  expect(await sessionOf(tasks)).toMatchObject({ pomodoro: { adjustment: -20 } })
  await tasks.stopSession(session)
  const stopwatch = await start(tasks, 'stopwatch')
  await tasks.adjustSession(stopwatch, 3)
  await tasks.stopSession(stopwatch)
  // Another account goes on with the last change.
  const other = open(accountA)
  await start(other, 'pomodoro')
  expect(await sessionOf(other)).toMatchObject({ pomodoro: { adjustment: -20 } })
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
