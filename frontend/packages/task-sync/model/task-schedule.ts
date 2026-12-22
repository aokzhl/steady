import { addDays, isCalendarDay } from './calendar-day.ts'

// The rules of «Расписание» of a one-off task, the same on every client (spec #139): the presets,
// the typed day, the month to choose from, and a time that needs a day. A day is copied as it is
// kept, `2026-12-24`. Pure: no database, no platform. `@steady/task-sync/task-schedule` exports it
// for every client.

export type TaskSchedule = {
  /** The planned day, `YYYY-MM-DD`; null is «Без даты». */
  day: string | null
  /** Minutes since midnight; null is no time, the only value without a day. */
  plannedTime: number | null
}

/** What to tell about text that `enteredDay` does not read. */
export const dayProblem = 'Не удалось разобрать дату. Пример: 24.12.2026'

/** The years a day can be typed in; a year of two digits is more likely a mistake. */
const years = /^(19|2\d)\d\d$/

/** `YYYY-MM-DD` of a real day in one of `years`, else null. */
function dayOf(year: number, month: string, date: string): string | null {
  const day = `${year}-${month.padStart(2, '0')}-${date.padStart(2, '0')}`
  return years.test(String(year)) && isCalendarDay(day) ? day : null
}

/**
 * The day typed as `24.12.2026`, as `24.12`, the nearest one from `today` on, or pasted as it is
 * copied, `2026-12-24`; null for anything else.
 */
export function enteredDay(text: string, today: string): string | null {
  const copied = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text.trim())
  if (copied) return dayOf(Number(copied[1]), copied[2]!, copied[3]!)
  const [, date, month, year] = /^(\d\d?)\.(\d\d?)(?:\.(\d{4}))?$/.exec(text.trim()) ?? []
  if (!date || !month) return null
  if (year) return dayOf(Number(year), month, date)
  // 29 February comes back in eight years at the latest.
  const current = Number(today.slice(0, 4))
  for (let next = current; next <= current + 8; next += 1) {
    const day = dayOf(next, month, date)
    if (day !== null && day >= today) return day
  }
  return null
}

/** A day as its field shows it, `24.12.2026`; empty without one. */
export function typedDay(day: string | null): string {
  return day === null ? '' : day.split('-').reverse().join('.')
}

/** The quick choices of a day. */
export function schedulePresets(today: string): { label: string; day: string }[] {
  return [
    { label: 'Сегодня', day: today },
    { label: 'Завтра', day: addDays(today, 1) },
    { label: 'Через неделю', day: addDays(today, 7) },
  ]
}

/** The quick choices of a time, in minutes since midnight. */
export const timePresets: readonly number[] = [9 * 60, 13 * 60, 18 * 60]

/** The days of the month of `day` for its grid: six weeks from Monday. */
export function monthDays(day: string): string[] {
  const first = day.slice(0, 8) + '01'
  const fromMonday = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7
  return Array.from({ length: 42 }, (_, index) => addDays(first, index - fromMonday))
}

/** The schedule moved to `day`; no date takes the time away too. */
export function withDay({ plannedTime }: TaskSchedule, day: string | null): TaskSchedule {
  return { day, plannedTime: day === null ? null : plannedTime }
}

/** The schedule with the time `minutes`, null to remove it; without a date it takes today. */
export function withTime(
  { day }: TaskSchedule,
  minutes: number | null,
  today: string,
): TaskSchedule {
  return { day: minutes === null ? day : (day ?? today), plannedTime: minutes }
}
