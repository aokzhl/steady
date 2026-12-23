import { addDays, deviceDayAndTime, monthAndDate } from './calendar-day.ts'
import { deliveryNote } from './delivery-note.ts'
import type { TaskDelivery } from './task-schema.ts'

// How a task row reads on every client of variant A: its metadata line, the label of its
// schedule chip and the accessible names of its actions.

/** The day of a row of a list of today only, which takes no day. */
const todayLabel = 'Сегодня'

/** Russian short month names in the genitive, as «23 дек.» reads; the same on every engine. */
const shortMonths = [
  'янв.',
  'февр.',
  'мар.',
  'апр.',
  'мая',
  'июн.',
  'июл.',
  'авг.',
  'сент.',
  'окт.',
  'нояб.',
  'дек.',
]

/**
 * The planned day relative to `today`, both `YYYY-MM-DD`: «Сегодня», «Завтра», else the day and
 * the short month («23 дек.»), with the year if it is another one; «Без даты» without a day.
 */
export function dayLabel(day: string | null, today: string): string {
  if (day === null) return 'Без даты'
  if (day === today) return 'Сегодня'
  if (day === addDays(today, 1)) return 'Завтра'
  return dayAndMonth(day, today)
}

/** «23 дек.», and «1 янв. 2027» when it is not of the year of `today`. */
function dayAndMonth(day: string, today: string) {
  const [month, date] = monthAndDate(day)
  const year = day.slice(0, 4)
  return `${date} ${shortMonths[month - 1]}` + (year === today.slice(0, 4) ? '' : ' ' + year)
}

/**
 * The moment of a mark relative to `today`: «Выполнено сегодня, 14:05», «Выполнено вчера,
 * 18:20», «Выполнено 18 дек., 09:12»; null without a known moment.
 */
function completionMoment(completedAt: string | null, today: string): string | null {
  const at = completedAt === null ? null : deviceDayAndTime(completedAt)
  if (!at) return null
  const day =
    at.day === today
      ? 'сегодня'
      : at.day === addDays(today, -1)
        ? 'вчера'
        : dayAndMonth(at.day, today)
  return `Выполнено ${day}, ${at.time}`
}

/**
 * Whether an occurrence is overdue: open and not deleted, with a day before `today`. A missed day of a
 * repeating task is not: it is no debt (spec #141).
 */
export function isOverdue(
  occurrence: {
    scheduledOn?: string | null
    completed: boolean
    deletedAt?: string | null
    series?: object | null
  },
  today: string,
): boolean {
  const day = occurrence.scheduledOn ?? null
  if (occurrence.series) return false
  if (occurrence.completed || (occurrence.deletedAt ?? null) !== null) return false
  return day !== null && day < today
}

/** The day with its planned time, joined by `separator`; the day alone without a time. */
function scheduled(day: string, minutes: number | null, separator: string) {
  return minutes === null ? day : day + separator + formatPlannedTime(minutes)
}

function noteOf(delivery: TaskDelivery | undefined) {
  return delivery ? deliveryNote(delivery) : null
}

/**
 * A planned time of day in minutes since midnight as the interface shows it: always 24-hour
 * («09:00»), whatever the device locale, since the interface is Russian only.
 */
export function formatPlannedTime(minutes: number): string {
  const whole = ((Math.floor(minutes) % 1440) + 1440) % 1440
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(Math.floor(whole / 60))}:${pad(whole % 60)}`
}

/** Minutes since midnight of a time of day held as a Date, in the device time zone. */
export function minutesOfDay(time: Date): number {
  return time.getHours() * 60 + time.getMinutes()
}

/** Minutes since midnight of an «HH:MM» value, such as a time input gives; null if malformed. */
export function parsePlannedTime(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return null
  return hours * 60 + minutes
}

export type TaskRowMeta = {
  /**
   * The metadata line under the title: «Сегодня», «Завтра, 13:00», «16 нояб.», or the moment of
   * the mark in «Выполненные», «Выполнено вчера, 18:20»; null for a task without a date, whose
   * row shows no day.
   */
  schedule: string | null
  /** Whether the row is overdue; its day stands out. */
  overdue: boolean
  /** The delivery note of an account task, if Focus has not confirmed its change yet. */
  note: string | null
}

/** Where a row is planned: its day, the current day and its completion. */
type RowDay = {
  day: string | null
  today: string
  completed: boolean
  /**
   * The moment of the mark. Only «Выполненные» gives it: its rows show the moment instead of the
   * planned day, which stays when the moment is not known.
   */
  completedAt?: string | null
  /** The moment of the deletion; the day of a deleted task is not overdue. */
  deletedAt?: string | null
  /** `TaskOccurrence.series`: a day of a repeating task is not overdue either. */
  series?: object | null
}

type RowTime = {
  /** The planned time in minutes since midnight; null without a time. */
  minutes?: number | null
  delivery?: TaskDelivery
}

/**
 * The metadata line of a row: its day and planned time, or the moment of the mark with
 * `completedAt`, then its delivery note if any. Without
 * `day` it is a row of a list of today only, as the installed phone build lists.
 */
export function taskRowMeta(input: RowTime): TaskRowMeta & { schedule: string }
export function taskRowMeta(input: RowTime & RowDay): TaskRowMeta
export function taskRowMeta(input: RowTime & Partial<RowDay>): TaskRowMeta {
  const { minutes = null, delivery } = input
  const note = noteOf(delivery)
  if (input.today === undefined || input.day === undefined)
    return { schedule: scheduled(todayLabel, minutes, ', '), overdue: false, note }
  const {
    day,
    today,
    completed = false,
    completedAt = null,
    deletedAt = null,
    series = null,
  } = input
  const moment = completionMoment(completedAt, today)
  if (moment !== null) return { schedule: moment, overdue: false, note }
  return {
    schedule: day === null ? null : scheduled(dayLabel(day, today), minutes, ', '),
    overdue: isOverdue({ scheduledOn: day, completed, deletedAt, series }, today),
    note,
  }
}

/**
 * The schedule chip of the task details: «Сегодня · 09:00», «25 дек.», «Без даты». Without
 * `on` the task is planned for today.
 */
export function scheduleChipLabel(
  minutes: number | null,
  on?: { day: string | null; today: string },
): string {
  if (on?.day === null) return dayLabel(null, on.today)
  return scheduled(on ? dayLabel(on.day, on.today) : todayLabel, minutes, ' · ')
}

/** The accessible name of a row's completion checkbox. */
export function completionLabel(title: string): string {
  return 'Выполнено: ' + title
}

/** The accessible name of a row's ▶ button, which opens the time tools menu. */
export function timeToolsLabel(title: string): string {
  return 'Инструменты времени: ' + title
}

/**
 * The accessible label of a phone row's checkbox. It carries the state as text, since Maestro
 * on iOS matches labels and not checkbox states: «Задача, выполнено, Ожидает отправки».
 */
export function phoneCompletionLabel({
  title,
  completed,
  delivery,
}: {
  title: string
  completed: boolean
  delivery?: TaskDelivery
}): string {
  const note = noteOf(delivery)
  return title + (completed ? ', выполнено' : '') + (note ? ', ' + note : '')
}
