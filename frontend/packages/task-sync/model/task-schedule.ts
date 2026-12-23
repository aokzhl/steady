import { addDays, isCalendarDay } from './calendar-day.ts'
import {
  changeStart,
  changedRule,
  dropsUnseen,
  mondayOf,
  sameRepeat,
  weekDay,
  type Repeat,
  type RepeatKind,
} from './recurrence.ts'
import type { SeriesPlace } from './series.ts'
import { weekDayProblem } from './task-refusal.ts'
import { dayAndMonth, weekDaysLabel } from './task-row.ts'
import type { TaskOccurrence } from './task-schema.ts'

// The rules of «Расписание», the same on every client (spec #139, #141): the presets, the typed day,
// the month to choose from, a time that needs a day, and what a change does to a series. A day is copied
// as it is kept, `2026-12-24`. Pure: no database, no platform. `@steady/task-sync/task-schedule` exports
// it for every client.

export type TaskSchedule = {
  /** The planned day, `YYYY-MM-DD`; null is «Без даты», and for a week that its day is not chosen. */
  day: string | null
  /** Minutes since midnight; null is no time, the only value without a day but for a week of a series. */
  plannedTime: number | null
  /**
   * How a task repeats from its day on; null is not at all, the only value without a day. Where it is
   * left out, as by a client that does not show it, nothing is said about it.
   */
  repeat?: Repeat | null | undefined
}

/**
 * An occurrence moved from the day `from` to `to`, for `TaskSpace.undoMove`; null is a one-off task
 * without a date, or a week whose day is not chosen. `plannedTime` is the time a one-off task lost with
 * its date.
 */
export type MovedOccurrence = {
  occurrence: string
  from: string | null
  to: string | null
  plannedTime?: number | null
}

/** What tells of a move, with «Отменить». */
export const movedLabel = ({ to }: Pick<MovedOccurrence, 'to'>): string =>
  to === null ? 'День убран' : 'Перенесено'

/**
 * The schedule that moves an occurrence to `day` and keeps the rest of it, for `TaskSpace.setSchedule`;
 * a one-off task without a date loses its time, a week does not. And what undoes it, see `undoMove`.
 */
export function movedTo(
  { id, scheduledOn = null, plannedTime = null, series }: TaskOccurrence,
  day: string | null,
): { schedule: TaskSchedule; moved: MovedOccurrence } {
  const lost = day === null && !series
  return {
    schedule: { day, plannedTime: lost ? null : plannedTime },
    moved: { occurrence: id, from: scheduledOn, to: day, ...(lost ? { plannedTime } : {}) },
  }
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

/** The revisions of what «Расписание» changes: the day of the occurrence, and the rule of its task. */
export type ScheduleRevisions = { schedule: number; recurrence: number }

/** The revisions a change was made on; an unknown one is the one this device holds now. */
export type BasedOn = { [Group in keyof ScheduleRevisions]?: number | undefined }

/** What «Расписание» was opened on. */
export type OpenedSchedule = {
  schedule: TaskSchedule
  /** Undefined until they are known, and for a task not created yet. */
  revisions: ScheduleRevisions | undefined
  /** What the occurrence of a series was of, with its rule: what is after it goes with a change. */
  series?: SeriesPlace | null | undefined
  /** What the user has chosen since, as in `ScheduleDraft`. */
  chosen?: ChosenFields | undefined
}

/** What the user has chosen in «Расписание», also when it is what was there before. */
export type ChosenFields = { [Field in 'day' | 'plannedTime' | 'repeat']?: true }

/** Which of the fields of `next` are a choice: a value of its own, or one chosen again. */
function choicesOf(
  next: TaskSchedule,
  { schedule: before, chosen = {} }: Pick<OpenedSchedule, 'schedule' | 'chosen'>,
) {
  return {
    day: chosen.day ?? next.day !== before.day,
    time: chosen.plannedTime ?? next.plannedTime !== before.plannedTime,
    repeat: chosen.repeat ?? !sameRepeat(next.repeat ?? null, before.repeat ?? null),
  }
}

/**
 * Takes the revisions that came after «Расписание» was opened, with the `schedule` the task has now.
 * If another device changed that meanwhile, the opened one is older than any revision known here:
 * the first ones make Focus find the conflict instead of replacing the change.
 */
export function withRevisions(
  opened: OpenedSchedule,
  schedule: TaskSchedule,
  revisions: ScheduleRevisions | undefined,
): OpenedSchedule {
  if (opened.revisions !== undefined || revisions === undefined) return opened
  const { schedule: day, recurrence } = revisions
  const same = sameSchedule(opened.schedule, schedule)
  return {
    ...opened,
    revisions: same ? { schedule: day, recurrence } : { schedule: 1, recurrence: 1 },
  }
}

/** What «Готово» gives to `TaskSpace.setSchedule`. */
export type AppliedSchedule = { schedule: TaskSchedule; basedOn: BasedOn }

/**
 * What «Готово» applies of the `chosen` schedule, over the one the task has now. In a series the day,
 * the time and the repeat change apart: what the user left as it was is no choice against another
 * device, so it is the one of now. What both changed, each to a value of its own, is based on the
 * opened one, and Focus finds the conflict. The day and the time of a one-off task are one choice.
 */
export function scheduleToApply(
  chosen: TaskSchedule,
  opened: OpenedSchedule,
  current: { schedule: TaskSchedule } & Pick<TaskOccurrence, 'series' | 'ended'>,
): AppliedSchedule {
  const { schedule: before, revisions, series: seen } = opened
  const { schedule: now, series, ended } = current
  const { schedule: day, recurrence } = revisions ?? {}
  if (!series && !ended) return { schedule: chosen, basedOn: { schedule: day, recurrence } }
  const choices = choicesOf(chosen, opened)
  const schedule = {
    day: choices.day ? chosen.day : now.day,
    plannedTime: choices.time ? chosen.plannedTime : now.plannedTime,
    repeat: (choices.repeat ? chosen.repeat : now.repeat) ?? null,
  }
  const sameTime = schedule.plannedTime === now.plannedTime
  const same = sameRepeat(schedule.repeat, now.repeat ?? null)
  /** Whether the user and another device left what was there for two different values. */
  const both =
    (!sameTime && now.plannedTime !== before.plannedTime) ||
    (!same && !sameRepeat(now.repeat ?? null, before.repeat ?? null))
  /** Whether it takes away what another device has changed from a later day on. */
  const unseen =
    series != null &&
    !(sameTime && same) &&
    dropsUnseen(
      changedRule(series.rule, series, { repeat: schedule.repeat, time: schedule.plannedTime }),
      series.rule,
      series,
      seen?.rule ?? null,
    )
  return {
    // A one-off task without a date has no time either.
    schedule: series ? schedule : withDay(schedule, schedule.day),
    basedOn: { schedule: day, recurrence: both || unseen ? recurrence : undefined },
  }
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
  /**
   * What the occurrence of a series is of: then a new day moves this one alone, a week takes a day of it
   * or none, and nothing chooses a day by itself. Null for a one-off task and a new one.
   */
  series: SeriesPlace | null
  /** What the user has chosen; without a field it is as it was opened. */
  chosen?: ChosenFields
}

/** The draft of «Расписание» for a one-off task, or for an occurrence of `series`. */
export function openSchedule(
  schedule: TaskSchedule,
  today: string,
  series: SeriesPlace | null = null,
): ScheduleDraft {
  const week = series?.period === 'week' && series.on !== mondayOf(today) ? series.on : null
  return {
    schedule,
    typed: typedDay(schedule.day),
    problem: null,
    month: schedule.day ?? week ?? today,
    series,
  }
}

/**
 * The draft over the occurrence as it is now. In a series what the user left as it was follows another
 * device, as `scheduleToApply` takes it; the draft of a one-off task stays as it was opened.
 */
export function draftOver(
  draft: ScheduleDraft,
  opened: OpenedSchedule,
  current: Parameters<typeof scheduleToApply>[2],
): ScheduleDraft {
  const series = current.series ?? null
  if (!series && !current.ended) return { ...draft, series }
  const { schedule } = scheduleToApply(draft.schedule, { ...opened, chosen: draft.chosen }, current)
  const isRead = draft.typed === typedDay(draft.schedule.day)
  return { ...draft, schedule, series, typed: isRead ? typedDay(schedule.day) : draft.typed }
}

/**
 * What «Расписание» is opened on once the user changes something, with `draft` as it was before that: what
 * they had left as it was is the one of now. So a choice of the value it was opened with is a choice too,
 * and is made on what the user sees. A client keeps it with each change of the draft that `draftOver` gave.
 */
export function openedOver(
  { schedule: next, chosen }: Pick<ScheduleDraft, 'schedule' | 'chosen'>,
  opened: OpenedSchedule,
  current: Parameters<typeof scheduleToApply>[2] & { revisions: ScheduleRevisions | undefined },
): OpenedSchedule {
  const { schedule: now, revisions, series, ended } = current
  const { schedule: before } = opened
  if (!series && !ended) return opened
  const choices = choicesOf(next, { schedule: before, chosen })
  /** Whether the rule is still as the user last saw it, so that it may be the one of now. */
  const follows = !choices.time && !choices.repeat
  return {
    schedule: {
      day: (choices.day ? before : now).day,
      plannedTime: (choices.time ? before : now).plannedTime,
      repeat: (choices.repeat ? before : now).repeat ?? null,
    },
    revisions: opened.revisions &&
      revisions && {
        schedule: (choices.day ? opened.revisions : revisions).schedule,
        recurrence: (follows ? revisions : opened.revisions).recurrence,
      },
    series: follows ? (series ?? ended) : opened.series,
    chosen,
  }
}

/** `chosen` with the fields in which `next` differs from what the user saw. */
function withChosen({ schedule, chosen }: ScheduleDraft, next: TaskSchedule): ChosenFields {
  return {
    ...chosen,
    ...(next.day !== schedule.day ? { day: true } : {}),
    ...(next.plannedTime !== schedule.plannedTime ? { plannedTime: true } : {}),
    ...(sameRepeat(next.repeat ?? null, schedule.repeat ?? null) ? {} : { repeat: true }),
  }
}

/** The draft with `schedule`, whose day is in view if it is `chosen` or another one. */
function moved(draft: ScheduleDraft, schedule: TaskSchedule, chosen = false): ScheduleDraft {
  const { day } = schedule
  const follows = day !== null && (chosen || day !== draft.schedule.day)
  return {
    ...draft,
    schedule,
    typed: typedDay(day),
    problem: null,
    month: follows ? day : draft.month,
    chosen: withChosen(draft, schedule),
  }
}

/** Whether `day` is outside the week of an occurrence of a week. */
export const isOutsideWeek = (day: string, { series }: Pick<ScheduleDraft, 'series'>): boolean =>
  series?.period === 'week' && mondayOf(day) !== series.on

/**
 * Takes a day from the presets or the month; null is «Без даты», which takes the time away too, or
 * «Убрать день» of a week, which does not. A day outside its week is not taken: the `problem` tells why.
 */
export function chooseDay(draft: ScheduleDraft, day: string | null): ScheduleDraft {
  const { schedule, series } = draft
  if (day !== null && isOutsideWeek(day, draft))
    return { ...draft, typed: typedDay(schedule.day), problem: weekDayProblem }
  return moved(draft, series ? { ...schedule, day } : withDay(schedule, day), true)
}

/** A time and a repeat need a day: without one it is today. The ones of a series have their days. */
const withNeededDay = (
  { series }: Pick<ScheduleDraft, 'series'>,
  schedule: TaskSchedule,
  today: string,
) =>
  series
    ? schedule
    : withRepeat(withTime(schedule, schedule.plannedTime, today), schedule.repeat ?? null, today)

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
  if (typed === typedDay(schedule.day)) return moved(draft, withNeededDay(draft, schedule, today))
  const day = enteredDay(typed, today)
  if (day === null) return { ...draft, problem: dayProblem }
  return isOutsideWeek(day, draft) ? { ...draft, problem: weekDayProblem } : chooseDay(draft, day)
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
  const schedule = { ...draft.schedule, repeat: { ...repeat, days } }
  return { ...draft, schedule, chosen: withChosen(draft, schedule) }
}

function chosen(
  draft: ScheduleDraft,
  take: (schedule: TaskSchedule) => TaskSchedule,
  today: string,
): ScheduleDraft {
  const read = readDay(draft, today)
  const schedule = take(read.schedule)
  return read.problem === null
    ? moved(read, withNeededDay(read, schedule, today))
    : { ...read, schedule, chosen: withChosen(read, schedule) }
}

/** What a line under the month tells: as it is, of what was chosen, or why a day was not taken. */
export type ScheduleNote = { text: string; state: 'told' | 'chosen' | 'wrong' }

/**
 * What a change does to an occurrence of a series, under the month of «Расписание»: a new day to this
 * one alone, the time and the repeat to the series from it on. `chosen` is what «Готово» would apply,
 * and `opened` what it was opened on.
 */
export function seriesNotes(
  { series, problem }: Pick<ScheduleDraft, 'problem'> & { series: SeriesPlace },
  chosen: TaskSchedule,
  opened: TaskSchedule,
  today: string,
): { day: ScheduleNote; rule: ScheduleNote } {
  const isMoved = chosen.day !== opened.day
  const from = dayAndMonth(changeStart(series.rule, series), today)
  const sameRule = sameSchedule({ ...chosen, day: null }, { ...opened, day: null })
  const ends = !sameRule && (chosen.repeat ?? null) === null && (opened.repeat ?? null) !== null
  const state = (changed: boolean) => (changed ? ('chosen' as const) : ('told' as const))
  const rule = {
    text: ends
      ? `Серия закончится перед ${from}, это выполнение станет разовым`
      : `Повтор и время изменятся с ${from}`,
    state: state(!sameRule),
  }
  if (series.period === 'day')
    return {
      day: {
        text: isMoved
          ? 'Перенесёт только это выполнение'
          : 'Новый день перенесёт только это выполнение',
        state: state(isMoved),
      },
      rule,
    }
  if (problem === weekDayProblem) return { day: { text: weekDayProblem, state: 'wrong' }, rule }
  const isKnown = chosen.day !== null
  const now = isKnown
    ? 'День выбран внутри недели.'
    : 'День не выбран: дело видно в «Сегодня» всю неделю.'
  return {
    day: {
      // Most of the short months have a full stop of their own.
      text: `${now} Доступны дни ${weekDaysLabel(series.on, today)}`.replace(/\.?$/, '.'),
      state: state(isMoved),
    },
    rule,
  }
}
