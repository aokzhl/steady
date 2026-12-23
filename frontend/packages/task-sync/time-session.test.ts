import { expect, test } from 'vitest'

import { activeSecondsOf, type FinishedSession } from './model/time-results.ts'
import {
  activeMs,
  applyCommand,
  clockText,
  sessionBusyProblem,
  sessionClock,
  type SessionCommand,
  type TimeSession,
} from './model/time-session.ts'

const nine = Date.parse('2026-12-24T09:00:00.000Z')
const minute = 60_000
const start: SessionCommand = {
  name: 'start',
  id: 'session',
  tool: 'stopwatch',
  owner: { task: 'task', occurrence: 'occurrence', parent: null, source: null },
  title: 'Отчёт',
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

const secondsOf = (results: readonly FinishedSession[]) =>
  results.map(({ segments }) => activeSecondsOf(segments))

test('seven active minutes with a pause are 420 seconds of one session', () => {
  const { session, results } = run([start, 0], ['pause', 5], ['resume', 30], ['stop', 32])
  expect(session).toBeNull()
  expect(secondsOf(results)).toEqual([420])
  expect(results).toEqual([
    {
      session: 'session',
      tool: 'stopwatch',
      owner: { task: 'task', occurrence: 'occurrence' },
      title: 'Отчёт',
      startedAt: '2026-12-24T09:00:00.000Z',
      endedAt: '2026-12-24T09:32:00.000Z',
      timeZone: 'Asia/Almaty',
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
  expect(secondsOf(results)).toEqual([600, 900])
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
  expect(secondsOf(run([start, 0], ['stop', 1 / 60]).results)).toEqual([1])
})

test('the parts of a second are counted together, not each cut off', () => {
  const second = 1 / 60
  const { results } = run(
    [start, 0],
    ['pause', 1.5 * second],
    ['resume', 5 * second],
    ['stop', 6.5 * second],
  )
  expect(secondsOf(results)).toEqual([3])
})

test('a command never goes back before what the session already has', () => {
  const { results } = run([start, 0], ['pause', 5], ['resume', 2], ['stop', 6])
  expect(secondsOf(results)).toEqual([360])
  expect(results).toMatchObject([{ endedAt: '2026-12-24T09:06:00.000Z' }])
  const stopped = run([start, 0], ['pause', 5], ['stop', 1]).results
  expect(secondsOf(stopped)).toEqual([300])
  expect(stopped).toMatchObject([{ endedAt: '2026-12-24T09:05:00.000Z' }])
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
  expect(secondsOf([result!])).toEqual([780])
  expect(result).toMatchObject({ endedAt: '2026-12-24T09:13:00.000Z' })
})

test('a clock put back without another one stands for a moment, and what was known stays', () => {
  let wall = nine
  const clock = sessionClock(() => wall)
  const at = (minutes: number) => ((wall += minutes * minute), clock.at(clock.read()))
  let session = applyCommand(null, start, clock.begin(clock.read())).session!
  expect(activeMs(session, at(10))).toBe(10 * minute)
  wall -= 120 * minute
  expect(activeMs(session, clock.at(clock.read()))).toBe(10 * minute)
  expect(activeMs(session, at(5))).toBe(15 * minute)
  session = applyCommand(session, { name: 'pause' }, clock.at(clock.read())).session!
  // The next part begins no earlier than the last one ended.
  session = applyCommand(
    session,
    { name: 'resume' },
    clock.begin(clock.read(), session.parts.at(-1)!.endedAt),
  ).session!
  const { result } = applyCommand(session, { name: 'stop' }, at(1))
  expect(secondsOf([result!])).toEqual([960])
})

test('the time reads as minutes and seconds', () => {
  const second = 1000
  expect([0, 59.9 * second, 425 * second, 75 * minute, 100 * minute].map(clockText)).toEqual([
    '00:00',
    '00:59',
    '07:05',
    '75:00',
    '100:00',
  ])
})
