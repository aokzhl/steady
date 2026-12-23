import { expect, test } from 'vitest'

import {
  dayBounds,
  dayTimeLabel,
  focusDay,
  resultSpan,
  workSecondsOnDay,
} from './model/focus-day.ts'
import type { TimeResult } from './index.ts'

type Segment = [kind: 'work' | 'break', from: string, until: string]

const result = (
  segments: Segment[],
  { tool = 'stopwatch', fullPomodoros = 0 }: Partial<TimeResult> = {},
) => ({
  tool,
  fullPomodoros,
  startedAt: segments[0]![1],
  endedAt: segments.at(-1)![2],
  segments: segments.map(([kind, startedAt, endedAt]) => ({ kind, startedAt, endedAt })),
})

// 23:50–00:10 in Almaty, five hours ahead of UTC, with a pause and a break in it.
const overMidnight = result(
  [
    ['work', '2026-12-24T18:50:00.000Z', '2026-12-24T18:55:00.000Z'],
    ['work', '2026-12-24T18:55:00.000Z', '2026-12-24T19:10:00.000Z'],
    ['break', '2026-12-24T19:10:00.000Z', '2026-12-24T19:15:00.000Z'],
    ['work', '2026-12-24T19:30:00.000Z', '2026-12-24T19:31:00.000Z'],
  ],
  { tool: 'pomodoro', fullPomodoros: 1 },
)

test('the work from 23:50 to 00:10 is 10 minutes of each day, without pauses and breaks', () => {
  const on = (day: string, zone = 'Asia/Almaty') => workSecondsOnDay([overMidnight], day, zone)
  expect([on('2026-12-23'), on('2026-12-24'), on('2026-12-25'), on('2026-12-26')]).toEqual([
    0, 600, 660, 0,
  ])
  // Elsewhere it is within one day.
  expect(on('2026-12-24', 'Europe/London')).toBe(1260)
})

test('the parts of a second are counted over all the results', () => {
  const short = result([['work', '2026-12-24T09:00:00.000Z', '2026-12-24T09:00:01.500Z']])
  expect(workSecondsOnDay([short, short], '2026-12-24', 'UTC')).toBe(3)
})

test('a day is as long as its zone makes it', () => {
  expect(dayBounds('2026-12-24', 'Asia/Almaty')).toEqual({
    from: '2026-12-23T19:00:00.000Z',
    until: '2026-12-24T19:00:00.000Z',
  })
  // 23 and 25 hours, with the change of the clock at night.
  expect(dayBounds('2026-03-29', 'Europe/Berlin')).toEqual({
    from: '2026-03-28T23:00:00.000Z',
    until: '2026-03-29T22:00:00.000Z',
  })
  expect(dayBounds('2026-10-25', 'Europe/Berlin')).toEqual({
    from: '2026-10-24T22:00:00.000Z',
    until: '2026-10-25T23:00:00.000Z',
  })
  // In Santiago the clock goes from midnight to one: the day begins at one.
  expect(dayBounds('2026-09-06', 'America/Santiago').from).toBe('2026-09-06T04:00:00.000Z')
  // A zone of another device this one does not know.
  expect(dayBounds('2026-12-24', 'Mars/Olympus').from).toBe('2026-12-24T00:00:00.000Z')
  expect(dayBounds('2026-12-24', '+05:00').from).toBe('2026-12-23T19:00:00.000Z')
})

test('the day has the time of each tool and the pomodoros of what ended on it', () => {
  const stopwatch = result([['work', '2026-12-25T05:00:00.000Z', '2026-12-25T05:15:00.000Z']])
  const all = [overMidnight, stopwatch]
  expect(focusDay(all, '2026-12-25', 'Asia/Almaty')).toEqual({
    seconds: 1560,
    byTool: { pomodoro: 660, stopwatch: 900, timer: 0 },
    fullPomodoros: 1,
  })
  expect(focusDay(all, '2026-12-24', 'Asia/Almaty')).toMatchObject({
    seconds: 600,
    fullPomodoros: 0,
  })
})

test('the time of a day and of a session reads as in the design', () => {
  expect([0, 59, 2400].map(dayTimeLabel)).toEqual(['0 мин', 'Меньше минуты', '40 мин'])
  const local = (day: number, hours: number, minutes: number) =>
    new Date(2026, 10, day, hours, minutes).toISOString()
  const span = (startedAt: string, endedAt: string) =>
    resultSpan({ startedAt, endedAt }, '2026-11-20')
  expect(span(local(20, 11, 0), local(20, 11, 15))).toBe('11:00–11:15')
  expect(span(local(18, 14, 0), local(18, 14, 54))).toBe('18 нояб., 14:00–14:54')
  expect(span(local(19, 23, 50), local(20, 0, 10))).toBe('19 нояб., 23:50–00:10')
})
