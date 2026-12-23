import { dayAndMonth } from './task-row.ts'
import { daysInAnyZone, resultOfDays } from './time-report.ts'
import { activeTimeLabel, type TimeResult, type TimeTool } from './time-results.ts'
import { clockAt } from './zone-days.ts'

// What the time tools counted on one day (spec #142, «Итог дня»). Pure: no database, no platform.
// `@steady/task-sync/focus-day` exports it for every client.

/** How many results «Последние записи» shows (Q12 (#136)). */
export const lastResults = 5

/**
 * The moments the results of `day` are between, as `TimeResultsFilter` takes them. A session is of the days
 * of the zone it began in, so there may be more in them than the day has: `focusDay` leaves it out.
 */
export const dayBounds = (day: string): { from: string; until: string } => daysInAnyZone(day, day)

/** «Итог дня». */
export type FocusDay = {
  seconds: number
  byTool: Record<TimeTool, number>
  /** The full pomodoros of the sessions that ended on the day. */
  fullPomodoros: number
}

/**
 * What the saved results have on a day, each by the zone its session began in, as «Отчёт» counts them
 * (`timeReport`); the session that goes on is not in it (Q12 (#136)).
 */
export function focusDay(
  results: readonly Pick<
    TimeResult,
    'segments' | 'tool' | 'endedAt' | 'timeZone' | 'fullPomodoros'
  >[],
  day: string,
): FocusDay {
  const total: FocusDay = {
    seconds: 0,
    byTool: { pomodoro: 0, stopwatch: 0, timer: 0 },
    fullPomodoros: 0,
  }
  for (const result of results) {
    const own = resultOfDays(result, day, day)
    if (!own) continue
    total.seconds += own.seconds
    total.byTool[result.tool] += own.seconds
    total.fullPomodoros += own.fullPomodoros
  }
  return total
}

/** The time of a day in it: «40 мин», and «0 мин» without any. */
export const dayTimeLabel = (seconds: number): string =>
  seconds === 0 ? '0 мин' : activeTimeLabel({ activeSeconds: seconds })

/** When a session was, by the clock of the zone it began in: «11:00–11:15», «18 нояб., 14:00–14:54». */
export function resultSpan(
  { startedAt, endedAt, timeZone }: Pick<TimeResult, 'startedAt' | 'endedAt' | 'timeZone'>,
  today: string,
): string {
  const [from, until] = [clockAt(startedAt, timeZone), clockAt(endedAt, timeZone)]
  const day = from.day === today ? '' : dayAndMonth(from.day, today) + ', '
  return `${day}${from.time}–${until.time}`
}
