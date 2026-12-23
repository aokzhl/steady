import { expect, test } from 'vitest'

import {
  activeMs,
  applyCommand,
  clockText,
  sessionBusyProblem,
  sessionClock,
  spokenTime,
  type SessionCommand,
  type TimeSession,
} from './model/time-session.ts'

const nine = Date.parse('2026-12-24T09:00:00.000Z')
const minute = 60_000
const start: SessionCommand = {
  name: 'start',
  id: 'session',
  tool: 'stopwatch',
  owner: { task: 'task', occurrence: 'occurrence', title: 'Отчёт' },
  timeZone: 'Asia/Almaty',
}

/** Carries out commands at minutes after nine, each on what the previous one left. */
function run(...steps: [command: SessionCommand | 'pause' | 'resume' | 'stop', at: number][]) {
  let session: TimeSession | null = null
  const results = []
  for (const [command, at] of steps) {
    const name = typeof command === 'string' ? { name: command } : command
    const next = applyCommand(session, name, nine + at * minute)
    session = next.session
    if (next.result) results.push(next.result)
  }
  return { session, results }
}

test('seven active minutes with a pause are 420 seconds of one session', () => {
  const { session, results } = run([start, 0], ['pause', 5], ['resume', 30], ['stop', 32])
  expect(session).toBeNull()
  expect(results).toEqual([
    {
      session: 'session',
      tool: 'stopwatch',
      owner: { task: 'task', occurrence: 'occurrence', title: 'Отчёт' },
      startedAt: '2026-12-24T09:00:00.000Z',
      endedAt: '2026-12-24T09:32:00.000Z',
      timeZone: 'Asia/Almaty',
      activeSeconds: 420,
      fullPomodoros: 0,
      endReason: 'stopped',
      plan: null,
      segments: [
        {
          kind: 'work',
          startedAt: '2026-12-24T09:00:00.000Z',
          endedAt: '2026-12-24T09:05:00.000Z',
        },
        {
          kind: 'work',
          startedAt: '2026-12-24T09:30:00.000Z',
          endedAt: '2026-12-24T09:32:00.000Z',
        },
      ],
    },
  ])
})

test('two runs of 10 and 15 minutes are two results of 25 minutes together', () => {
  const { results } = run([start, 0], ['stop', 10], [start, 20], ['stop', 35])
  expect(results.map(({ activeSeconds }) => activeSeconds)).toEqual([600, 900])
})

test('a second start is refused, also over a pause', () => {
  expect(() => run([start, 0], [start, 1])).toThrow(sessionBusyProblem)
  expect(() => run([start, 0], ['pause', 1], [start, 2])).toThrow(sessionBusyProblem)
})

test('a repeated pause, resume or stop changes nothing', () => {
  const once = run([start, 0], ['pause', 5])
  expect(run([start, 0], ['pause', 5], ['pause', 6])).toEqual(once)
  const running = run([start, 0], ['pause', 5], ['resume', 7])
  expect(run([start, 0], ['pause', 5], ['resume', 7], ['resume', 9])).toEqual(running)
  expect(run([start, 0], ['stop', 5], ['stop', 6]).results).toHaveLength(1)
})

test('a session stopped at once, on a pause too, ends without a result', () => {
  expect(run([start, 0], ['stop', 0])).toEqual({ session: null, results: [] })
  expect(run([start, 0], ['stop', 0.9 / 60])).toEqual({ session: null, results: [] })
  expect(run([start, 0], ['pause', 0], ['stop', 60])).toEqual({ session: null, results: [] })
  expect(run([start, 0], ['stop', 1 / 60]).results).toMatchObject([{ activeSeconds: 1 }])
})

test('the parts of a second are counted together, not each cut off', () => {
  const second = 1 / 60
  const { results } = run(
    [start, 0],
    ['pause', 1.5 * second],
    ['resume', 5 * second],
    ['stop', 6.5 * second],
  )
  expect(results).toMatchObject([{ activeSeconds: 3 }])
})

test('a command never goes back before what the session already has', () => {
  const { results } = run([start, 0], ['pause', 5], ['resume', 2], ['stop', 6])
  const [result] = results
  expect(result).toMatchObject({ activeSeconds: 360, endedAt: '2026-12-24T09:06:00.000Z' })
  expect(run([start, 0], ['pause', 5], ['stop', 1]).results).toMatchObject([
    { activeSeconds: 300, endedAt: '2026-12-24T09:05:00.000Z' },
  ])
})

test('the clock of the device moves no running time, only the moment of the next part', () => {
  let wall = nine
  let steady = 5000
  const pass = (minutes: number) => {
    wall += minutes * minute
    steady += minutes * minute
  }
  const clock = sessionClock(
    () => wall,
    () => steady,
  )
  let session = applyCommand(null, start, clock.begin(clock.read())).session!
  pass(5)
  // The user puts the clock two hours ahead.
  wall += 120 * minute
  pass(5)
  expect(activeMs(session, clock.at(clock.read()))).toBe(10 * minute)
  session = applyCommand(session, { name: 'pause' }, clock.at(clock.read())).session!
  // Then back, before the end of the first part.
  wall = nine
  const resumed = clock.begin(clock.read(), session.parts.at(-1)!.endedAt)
  session = applyCommand(session, { name: 'resume' }, resumed).session!
  pass(3)
  expect(activeMs(session, clock.at(clock.read()))).toBe(13 * minute)
  const { result } = applyCommand(session, { name: 'stop' }, clock.at(clock.read()))
  expect(result).toMatchObject({ activeSeconds: 780, endedAt: '2026-12-24T09:13:00.000Z' })
})

test('the time reads as minutes and seconds, and in words for a screen reader', () => {
  const second = 1000
  expect([0, 59.9 * second, 425 * second, 75 * minute, 100 * minute].map(clockText)).toEqual([
    '00:00',
    '00:59',
    '07:05',
    '75:00',
    '100:00',
  ])
  expect([0, 61 * second, 22 * minute, 425 * second].map(spokenTime)).toEqual([
    '0 секунд',
    '1 минута 1 секунда',
    '22 минуты',
    '7 минут 5 секунд',
  ])
})
