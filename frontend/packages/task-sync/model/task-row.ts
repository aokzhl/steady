import { deliveryNote } from './delivery-note.ts'
import type { TaskDelivery } from './task-schema.ts'

// How a task row reads on every client of variant A: its metadata line, the label of its
// schedule chip and the accessible names of its actions.

/** The day of every row: Today lists only today's tasks. */
const todayLabel = 'Сегодня'

/** The day with its planned time, joined by `separator`; the day alone without a time. */
function scheduled(minutes: number | null, separator: string) {
  return minutes === null ? todayLabel : todayLabel + separator + formatPlannedTime(minutes)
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
  /** The metadata line under the title: «Сегодня» or «Сегодня, 09:00». */
  schedule: string
  /** The delivery note of an account task, if Focus has not confirmed its change yet. */
  note: string | null
}

/** The metadata line of a row: its day and planned time, then its delivery note if any. */
export function taskRowMeta({
  minutes = null,
  delivery,
}: {
  minutes?: number | null
  delivery?: TaskDelivery
}): TaskRowMeta {
  return { schedule: scheduled(minutes, ', '), note: noteOf(delivery) }
}

/** The schedule chip of the task details: «Сегодня · 09:00». */
export function scheduleChipLabel(minutes: number | null): string {
  return scheduled(minutes, ' · ')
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
