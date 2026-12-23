import { addDays } from './calendar-day.ts'
import type { TimeSegment } from './time-results.ts'

// The days of a time zone, for what the time tools counted: a session belongs to the days of the zone it
// began in, wherever it is looked at (`docs/MVP.md`). Pure: no database, no platform.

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

const starts = new Map<string, number>()
/**
 * The moment the day (`YYYY-MM-DD`) begins in `timeZone`, in ms. Kept once found: asking for the clock of a
 * zone is slow on the phone, and the results of a month ask for the same days again and again.
 */
export function dayStart(day: string, timeZone: string): number {
  const key = `${timeZone} ${day}`
  const known = starts.get(key)
  if (known !== undefined) return known
  const midnight = Date.parse(day + 'T00:00:00Z')
  const first = midnight - offsetAt(midnight, timeZone)
  const second = midnight - offsetAt(first, timeZone)
  // Where the clock goes ahead at midnight there is no such time, and the day begins after it.
  const start = second === midnight - offsetAt(second, timeZone) ? second : Math.max(first, second)
  starts.set(key, start)
  return start
}

/** The day of a moment, in ms, in `timeZone`. */
export function dayIn(moment: number, timeZone: string): string {
  let day = new Date(moment).toISOString().slice(0, 10)
  while (moment < dayStart(day, timeZone)) day = addDays(day, -1)
  for (let next = addDays(day, 1); moment >= dayStart(next, timeZone); next = addDays(day, 1))
    day = next
  return day
}

const wholeDay = 86_400_000

/** What the clock of `timeZone` shows at an ISO 8601 moment: the day and `HH:MM`. */
export function clockAt(moment: string, timeZone: string): { day: string; time: string } {
  const at = Date.parse(moment)
  const day = dayIn(at, timeZone)
  const start = dayStart(day, timeZone)
  // Only on a day the clock was changed the time since midnight is not what it shows.
  const isEven = dayStart(addDays(day, 1), timeZone) - start === wholeDay
  const shown = isEven ? at - start : (at + offsetAt(at, timeZone)) % wholeDay
  return { day, time: new Date(shown).toISOString().slice(11, 16) }
}

/**
 * What the clock of `timeZone` is told by at a moment when the one of the device, `ofDevice`, shows another
 * time: «UTC−5», «UTC+5:30»; null when both show the same.
 */
export function otherClock(moment: string, timeZone: string, ofDevice: string): string | null {
  if (timeZone === ofDevice) return null
  const at = Date.parse(moment)
  const offset = offsetAt(at, timeZone)
  if (offset === offsetAt(at, ofDevice)) return null
  const minutes = Math.abs(offset) / 60_000
  if (minutes === 0) return 'UTC'
  const rest = minutes % 60 === 0 ? '' : ':' + String(minutes % 60).padStart(2, '0')
  return `UTC${offset < 0 ? '−' : '+'}${Math.floor(minutes / 60)}${rest}`
}

/**
 * The whole seconds of work of a session on each day of its zone. Together they are exactly its active
 * time: so the days of a week make the week, and nothing is lost or counted twice.
 */
export function workByDay({
  segments,
  timeZone,
}: {
  segments: readonly TimeSegment[]
  timeZone: string
}): Map<string, number> {
  const days = new Map<string, number>()
  let worked = 0
  const add = (day: string, ms: number) => {
    const whole = Math.floor((worked + ms) / 1000) - Math.floor(worked / 1000)
    worked += ms
    days.set(day, (days.get(day) ?? 0) + whole)
  }
  for (const { kind, startedAt, endedAt } of segments) {
    if (kind !== 'work') continue
    const end = Date.parse(endedAt)
    let from = Date.parse(startedAt)
    while (from < end) {
      const day = dayIn(from, timeZone)
      const until = Math.min(end, dayStart(addDays(day, 1), timeZone))
      add(day, until - from)
      from = until
    }
  }
  return days
}
