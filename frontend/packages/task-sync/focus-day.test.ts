import { expect, test } from 'vitest'

import { dayBounds, dayTimeLabel, focusDay, resultSpan } from './model/focus-day.ts'
import { dayStart } from './model/zone-days.ts'
import type { TimeResult } from './index.ts'

type Segment = [kind: 'work' | 'break', from: string, until: string]

const result = (
  segments: Segment[],
  { tool = 'stopwatch', fullPomodoros = 0, timeZone = 'Asia/Almaty' }: Partial<TimeResult> = {},
) => ({
  tool,
  fullPomodoros,
  timeZone,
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
  const on = (day: string, timeZone = 'Asia/Almaty') =>
    focusDay([{ ...overMidnight, timeZone }], day).seconds
  expect([on('2026-12-23'), on('2026-12-24'), on('2026-12-25'), on('2026-12-26')]).toEqual([
    0, 600, 660, 0,
  ])
  // One that began elsewhere is of the days of its own zone.
  expect(on('2026-12-24', 'Europe/London')).toBe(1260)
})

test('a day is as long as its zone makes it', () => {
  const start = (day: string, zone: string) => new Date(dayStart(day, zone)).toISOString()
  expect(start('2026-12-24', 'Asia/Almaty')).toBe('2026-12-23T19:00:00.000Z')
  // 23 and 25 hours, with the change of the clock at night.
  expect(start('2026-03-29', 'Europe/Berlin')).toBe('2026-03-28T23:00:00.000Z')
  expect(start('2026-03-30', 'Europe/Berlin')).toBe('2026-03-29T22:00:00.000Z')
  expect(start('2026-10-25', 'Europe/Berlin')).toBe('2026-10-24T22:00:00.000Z')
  expect(start('2026-10-26', 'Europe/Berlin')).toBe('2026-10-25T23:00:00.000Z')
  // In Santiago the clock goes from midnight to one: the day begins at one.
  expect(start('2026-09-06', 'America/Santiago')).toBe('2026-09-06T04:00:00.000Z')
  // A zone of another device this one does not know.
  expect(start('2026-12-24', 'Mars/Olympus')).toBe('2026-12-24T00:00:00.000Z')
  expect(start('2026-12-24', '+05:00')).toBe('2026-12-23T19:00:00.000Z')
})

test('the results of a day are asked for with the ones of any zone at its edges', () => {
  const { from, until } = dayBounds('2026-12-24')
  for (const zone of ['Pacific/Kiritimati', 'Asia/Almaty', 'America/New_York', '-12:00']) {
    expect(Date.parse(from)).toBeLessThanOrEqual(dayStart('2026-12-24', zone))
    expect(Date.parse(until)).toBeGreaterThanOrEqual(dayStart('2026-12-25', zone))
  }
})

test('the day has the time of each tool and the pomodoros of what ended on it', () => {
  const stopwatch = result([['work', '2026-12-25T05:00:00.000Z', '2026-12-25T05:15:00.000Z']])
  const all = [overMidnight, stopwatch]
  expect(focusDay(all, '2026-12-25')).toEqual({
    seconds: 1560,
    byTool: { pomodoro: 660, stopwatch: 900, timer: 0 },
    fullPomodoros: 1,
  })
  expect(focusDay(all, '2026-12-24')).toMatchObject({
    seconds: 600,
    fullPomodoros: 0,
  })
})

test('the time of a day and of a session reads as in the design', () => {
  expect([0, 59, 2400].map(dayTimeLabel)).toEqual(['0 мин', 'Меньше минуты', '40 мин'])
  const span = (startedAt: string, endedAt: string) =>
    resultSpan({ startedAt, endedAt, timeZone: 'Asia/Almaty' }, '2026-11-20')
  expect(span('2026-11-20T06:00:00.000Z', '2026-11-20T06:15:00.000Z')).toBe('11:00–11:15')
  expect(span('2026-11-18T09:00:00.000Z', '2026-11-18T09:54:00.000Z')).toBe('18 нояб., 14:00–14:54')
  expect(span('2026-11-19T18:50:00.000Z', '2026-11-19T19:10:00.000Z')).toBe('19 нояб., 23:50–00:10')
})
