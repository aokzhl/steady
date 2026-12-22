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

/** Whether two schedules are the same: then there is nothing to apply. */
export const sameSchedule = (a: TaskSchedule, b: TaskSchedule) =>
  a.day === b.day && a.plannedTime === b.plannedTime

/** What «Расписание» was opened on, which `TaskSpace.setSchedule` takes as `basedOn`. */
export type OpenedSchedule = {
  schedule: TaskSchedule
  /** Undefined until it is known, and for a task not created yet. */
  revision: number | undefined
}

/**
 * Takes the revision that came after «Расписание» was opened, with the `schedule` the task has now.
 * If another device changed that meanwhile, the opened one is older than any revision known here:
 * the first one makes Focus find the conflict instead of replacing the change.
 */
export function withRevision(
  opened: OpenedSchedule,
  schedule: TaskSchedule,
  revision: number | undefined,
): OpenedSchedule {
  if (opened.revision !== undefined || revision === undefined) return opened
  return { ...opened, revision: sameSchedule(opened.schedule, schedule) ? revision : 1 }
}

/**
 * What the user chooses in «Расписание» until «Готово»: a client keeps it while «Расписание» is open
 * and changes it with the functions below. What arrives from another device does not change it.
 */
export type ScheduleDraft = {
  schedule: TaskSchedule
  /** The text of the day field; until it is read it may differ from the day. */
  typed: string
  /** Why the typed day could not be read; null while there is nothing to correct. */
  problem: string | null
  /** A day of the month in view, which a client changes to leaf through the months. */
  month: string
}

export function openSchedule(schedule: TaskSchedule, today: string): ScheduleDraft {
  return {
    schedule,
    typed: typedDay(schedule.day),
    problem: null,
    month: schedule.day ?? today,
  }
}

/** The draft with `schedule`, whose day is in view if it is `chosen` or another one. */
function moved(draft: ScheduleDraft, schedule: TaskSchedule, chosen = false): ScheduleDraft {
  const { day } = schedule
  const follows = day !== null && (chosen || day !== draft.schedule.day)
  return {
    schedule,
    typed: typedDay(day),
    problem: null,
    month: follows ? day : draft.month,
  }
}

/** Takes a day from the presets or the month; null is «Без даты», which takes the time away too. */
export function chooseDay(draft: ScheduleDraft, day: string | null): ScheduleDraft {
  return moved(draft, withDay(draft.schedule, day), true)
}

/** Takes the text of the day field, which `readDay` reads once it is whole. */
export function typeDay(draft: ScheduleDraft, typed: string): ScheduleDraft {
  return { ...draft, typed, problem: null }
}

/**
 * Reads the typed day, as before the draft is applied: without a `problem` its `schedule` is what the
 * user chose, a time always with a day.
 */
export function readDay(draft: ScheduleDraft, today: string): ScheduleDraft {
  const { schedule, typed } = draft
  // A time chosen beside a text that was not a day still needs one.
  if (typed === typedDay(schedule.day))
    return moved(draft, withTime(schedule, schedule.plannedTime, today))
  const day = enteredDay(typed, today)
  return day === null
    ? { ...draft, problem: dayProblem }
    : moved(draft, withDay(schedule, day), true)
}

/**
 * Takes a time, null to remove it; without a date it takes today. Beside a text that is not a day it
 * waits for the day.
 */
export function chooseTime(
  draft: ScheduleDraft,
  minutes: number | null,
  today: string,
): ScheduleDraft {
  const read = readDay(draft, today)
  return read.problem === null
    ? moved(read, withTime(read.schedule, minutes, today))
    : { ...read, schedule: { ...read.schedule, plannedTime: minutes } }
}
