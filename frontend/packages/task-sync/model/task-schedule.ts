import { addDays, isCalendarDay } from './calendar-day.ts'
import { sameRepeat, weekDay, type Repeat, type RepeatKind } from './recurrence.ts'

// The rules of «Расписание» of a one-off task, the same on every client (spec #139): the presets,
// the typed day, the month to choose from, and a time that needs a day. A day is copied as it is
// kept, `2026-12-24`. Pure: no database, no platform. `@steady/task-sync/task-schedule` exports it
// for every client.

export type TaskSchedule = {
  /** The planned day, `YYYY-MM-DD`; null is «Без даты». */
  day: string | null
  /** Minutes since midnight; null is no time, the only value without a day. */
  plannedTime: number | null
  /**
   * How a task repeats from its day on; null is not at all, the only value without a day. Where it is
   * left out, as by a client that does not show it, nothing is said about it.
   */
  repeat?: Repeat | null | undefined
}

/** A day of a series moved from `from` to `to`, for `TaskSpace.undoMove`. */
export type MovedOccurrence = { occurrence: string; from: string; to: string }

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

/** The schedule moved to `day`; no date takes the time and the repeat away too. */
export function withDay({ plannedTime, repeat }: TaskSchedule, day: string | null): TaskSchedule {
  return day === null
    ? { day, plannedTime: null, ...(repeat === undefined ? {} : { repeat: null }) }
    : { day, plannedTime, ...(repeat === undefined ? {} : { repeat }) }
}

/** The schedule with the time `minutes`, null to remove it; without a date it takes today. */
export function withTime(
  schedule: TaskSchedule,
  minutes: number | null,
  today: string,
): TaskSchedule {
  const day = minutes === null ? schedule.day : (schedule.day ?? today)
  return { ...schedule, day, plannedTime: minutes }
}

/** The schedule with a repeat, null to remove it; without a date the series begins today. */
export function withRepeat(
  schedule: TaskSchedule,
  repeat: Repeat | null,
  today: string,
): TaskSchedule {
  const day = repeat === null ? schedule.day : (schedule.day ?? today)
  // A client that says nothing about it still says nothing.
  return repeat === null && schedule.repeat === undefined
    ? { ...schedule, day }
    : { ...schedule, day, repeat }
}

/** Whether two schedules are the same: then there is nothing to apply. */
export const sameSchedule = (a: TaskSchedule, b: TaskSchedule) =>
  a.day === b.day &&
  a.plannedTime === b.plannedTime &&
  sameRepeat(a.repeat ?? null, b.repeat ?? null)

/**
 * What «Готово» applies of the `chosen` schedule. Another device may have made the task repeat while
 * «Расписание» was open, `opened` on a one-off one: the time and the repeat the user left as they were
 * are no choice against that, so they are the ones of the series, `current`, and a new day still moves
 * this one alone.
 */
export function scheduleToApply(
  chosen: TaskSchedule,
  opened: TaskSchedule,
  current: { schedule: TaskSchedule; series: object | null },
): TaskSchedule {
  if (current.series === null) return chosen
  const { plannedTime, repeat = null } = current.schedule
  return {
    day: chosen.day,
    plannedTime: chosen.plannedTime === opened.plannedTime ? plannedTime : chosen.plannedTime,
    repeat: sameRepeat(chosen.repeat ?? null, opened.repeat ?? null)
      ? repeat
      : (chosen.repeat ?? null),
  }
}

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

/** A time and a repeat need a day: without one it is today. */
const withNeededDay = (schedule: TaskSchedule, today: string) =>
  withRepeat(withTime(schedule, schedule.plannedTime, today), schedule.repeat ?? null, today)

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
  if (typed === typedDay(schedule.day)) return moved(draft, withNeededDay(schedule, today))
  const day = enteredDay(typed, today)
  return day === null
    ? { ...draft, problem: dayProblem }
    : moved(draft, withDay(schedule, day), true)
}

/**
 * Takes a time, null to remove it; without a date it takes today. Beside a text that is not a day it
 * waits for the day.
 */
export const chooseTime = (draft: ScheduleDraft, minutes: number | null, today: string) =>
  chosen(draft, (schedule) => ({ ...schedule, plannedTime: minutes }), today)

/**
 * Takes a kind of repeat, null to remove it; without a date the series begins today, and beside a text
 * that is not a day it waits as a time does. «По дням недели» begins with the days of the kind before
 * it: Monday to Friday, or the day of the week of the date.
 */
export function chooseRepeat(
  draft: ScheduleDraft,
  kind: RepeatKind | null,
  today: string,
): ScheduleDraft {
  const read = readDay(draft, today)
  const before = read.schedule.repeat ?? null
  if (kind === (before?.kind ?? null)) return read
  const days = before?.kind === 'weekdays' ? [1, 2, 3, 4, 5] : [weekDay(read.schedule.day ?? today)]
  const repeat = kind === 'days' ? { kind, days } : kind && { kind }
  return chosen(read, (schedule) => ({ ...schedule, repeat }), today)
}

/** Takes a day of the week for «По дням недели», or takes it away; the last one stays. */
export function toggleWeekDay(draft: ScheduleDraft, day: number): ScheduleDraft {
  const { repeat } = draft.schedule
  if (repeat?.kind !== 'days') return draft
  const others = repeat.days.filter((other) => other !== day)
  if (others.length === 0) return draft
  const days = repeat.days.includes(day) ? others : [...others, day].sort((a, b) => a - b)
  return { ...draft, schedule: { ...draft.schedule, repeat: { ...repeat, days } } }
}

function chosen(
  draft: ScheduleDraft,
  take: (schedule: TaskSchedule) => TaskSchedule,
  today: string,
): ScheduleDraft {
  const read = readDay(draft, today)
  const schedule = take(read.schedule)
  return read.problem === null ? moved(read, withNeededDay(schedule, today)) : { ...read, schedule }
}
