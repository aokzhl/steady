import { addDays, deviceDayAndTime } from './calendar-day.ts'
import { dayAndMonth } from './task-row.ts'
import {
  activeTimeLabel,
  type TimeResult,
  type TimeSegment,
  type TimeTool,
} from './time-results.ts'

// What the time tools counted on one day (spec #142, «Итог дня»). Pure: no database, no platform.
// `@steady/task-sync/focus-day` exports it for every client and for the report (#144).

export { deviceTimeZone } from './calendar-day.ts'

/** How many results «Последние записи» shows (Q12 (#136)). */
export const lastResults = 5

const fieldsIn = new Map<string, Intl.DateTimeFormat>()
/** The fields of the clock in `timeZone`; a zone this device does not know is told as UTC. */
function clockIn(timeZone: string): Intl.DateTimeFormat {
  const known = fieldsIn.get(timeZone)
  if (known) return known
  let clock: Intl.DateTimeFormat
  try {
    clock = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
  } catch {
    clock = clockIn('UTC')
  }
  fieldsIn.set(timeZone, clock)
  return clock
}

/** How far the clock of `timeZone` is ahead of UTC at a moment, in ms. */
function offsetAt(moment: number, timeZone: string): number {
  const fields = Object.fromEntries(
    clockIn(timeZone)
      .formatToParts(moment)
      .map(({ type, value }) => [type, Number(value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>
  const { year, month, day, hour, minute, second } = fields
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(moment / 1000) * 1000
}

/** The moment the day (`YYYY-MM-DD`) begins in `timeZone`, in ms. */
function dayStart(day: string, timeZone: string): number {
  const midnight = Date.parse(day + 'T00:00:00Z')
  const first = midnight - offsetAt(midnight, timeZone)
  const second = midnight - offsetAt(first, timeZone)
  // Where the clock goes ahead at midnight there is no such time, and the day begins after it.
  return second === midnight - offsetAt(second, timeZone) ? second : Math.max(first, second)
}

/** The moments a day begins and ends in `timeZone`, as `TimeResultsFilter` takes them. */
export const dayBounds = (day: string, timeZone: string): { from: string; until: string } => ({
  from: new Date(dayStart(day, timeZone)).toISOString(),
  until: new Date(dayStart(addDays(day, 1), timeZone)).toISOString(),
})

/**
 * The seconds of work on a day in `timeZone`: a session over midnight gives each day its part, and pauses
 * and breaks give none.
 */
export function workSecondsOnDay(
  results: readonly { segments: readonly TimeSegment[] }[],
  day: string,
  timeZone: string,
): number {
  const { from, until } = dayBounds(day, timeZone)
  const [first, end] = [Date.parse(from), Date.parse(until)]
  const work = results.flatMap(({ segments }) => segments.filter(({ kind }) => kind === 'work'))
  const ms = work.reduce((sum, { startedAt, endedAt }) => {
    const spent = Math.min(end, Date.parse(endedAt)) - Math.max(first, Date.parse(startedAt))
    return sum + Math.max(0, spent)
  }, 0)
  return Math.floor(ms / 1000)
}

/** «Итог дня». */
export type FocusDay = {
  seconds: number
  byTool: Record<TimeTool, number>
  /** The full pomodoros of the sessions that ended on the day. */
  fullPomodoros: number
}

/** What the saved results have on a day; the session that goes on is not in it (Q12 (#136)). */
export function focusDay(
  results: readonly Pick<TimeResult, 'segments' | 'tool' | 'endedAt' | 'fullPomodoros'>[],
  day: string,
  timeZone: string,
): FocusDay {
  const { from, until } = dayBounds(day, timeZone)
  const of = (tool: TimeTool) =>
    workSecondsOnDay(
      results.filter((result) => result.tool === tool),
      day,
      timeZone,
    )
  const ended = results.filter(({ endedAt }) => {
    const at = Date.parse(endedAt)
    return at >= Date.parse(from) && at < Date.parse(until)
  })
  return {
    seconds: workSecondsOnDay(results, day, timeZone),
    byTool: { pomodoro: of('pomodoro'), stopwatch: of('stopwatch'), timer: of('timer') },
    fullPomodoros: ended.reduce((sum, { fullPomodoros }) => sum + fullPomodoros, 0),
  }
}

/** The time of a day in it: «40 мин», and «0 мин» without any. */
export const dayTimeLabel = (seconds: number): string =>
  seconds === 0 ? '0 мин' : activeTimeLabel({ activeSeconds: seconds })

/** When a session was, by the clock of the device: «11:00–11:15», «18 нояб., 14:00–14:54». */
export function resultSpan(
  { startedAt, endedAt }: Pick<TimeResult, 'startedAt' | 'endedAt'>,
  today: string,
): string {
  const [from, until] = [deviceDayAndTime(startedAt), deviceDayAndTime(endedAt)]
  if (!from || !until) return ''
  const day = from.day === today ? '' : dayAndMonth(from.day, today) + ', '
  return `${day}${from.time}–${until.time}`
}
