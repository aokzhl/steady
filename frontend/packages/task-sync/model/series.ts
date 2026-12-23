import { occurrenceId } from './derived-id.ts'
import {
  givenDays,
  givesDay,
  newRule,
  nextGivenDay,
  readRule,
  repeatLabel,
  ruleOn,
  seriesStart,
  type Recurrence,
  type Repeat,
} from './recurrence.ts'
import type { TaskOccurrence } from './task-schema.ts'
import type { TaskSchedule } from './task-schedule.ts'

// The occurrences of a repeating task (spec #141, «Выполнения»): the ones a device computes from the
// rule, and the ones it keeps because something was done with them. Pure: no database, no platform.
// `@steady/task-sync/series` exports it for every client.

/**
 * What an occurrence of a series is of: the day `on` its rule gives, whatever day it was moved to,
 * and the rule. The occurrence a task had before it became a series is the one of its first day.
 */
export type SeriesPlace = { on: string; rule: Recurrence }

export { occurrencePlace } from './derived-id.ts'

/** The most days `TaskSpace.watchPeriod` takes: the six weeks of the grid of a month. */
export const longestPeriod = 42

/** A repeating task for the days a list needs. */
export type Series<Occurrence extends TaskOccurrence = TaskOccurrence> = {
  /** The task as an occurrence of its first day. */
  task: Occurrence
  rule: Recurrence
  /** The occurrences with a row that are of these days or planned for them. */
  kept: readonly Occurrence[]
}

/**
 * An occurrence read from its row, as one of the series of its task, whose rule is the text `rule`: `on`
 * is the day of the row. One without it is of the first day, on which the task was planned before it
 * became a series. The time is the one of the rule; the first day keeps its own under a rule without
 * one, which another device may have set at the same moment.
 */
export function placeOf<Occurrence extends TaskOccurrence>(
  text: unknown,
  on: string | null,
  occurrence: Occurrence,
): Occurrence {
  const rule = readRule(text)
  if (rule === null || occurrence.parent) return occurrence
  const day = on ?? (seriesStart(rule) || null)
  if (day === null) return occurrence
  return {
    ...occurrence,
    scheduledOn: occurrence.scheduledOn ?? day,
    plannedTime: ruleOn(rule, day).time ?? (on === null ? (occurrence.plannedTime ?? null) : null),
    series: { on: day, rule },
  }
}

/** The day an occurrence of a series is of; null for another task. */
const dayOf = ({ series }: TaskOccurrence) => series?.on ?? null

/** Whether an occurrence of a series was moved to another day than its own. */
export const isMoved = (occurrence: TaskOccurrence): boolean =>
  occurrence.series != null && (occurrence.scheduledOn ?? null) !== dayOf(occurrence)

/**
 * Whether an occurrence stays whatever the rule gives: it is done, moved, or has subtasks another
 * device added while the task became a series. Any other one is there only while the rule gives its day.
 */
const isPinned = (occurrence: TaskOccurrence) =>
  occurrence.completed || isMoved(occurrence) || (occurrence.children ?? []).length > 0

/**
 * The kept occurrences without the ones that give way to another one of the same day. Two devices that
 * made a task repeat from different days leave two for one of them: the one the task had before, which
 * is of the first day whatever rule Focus accepted, and the one of the rule, which the other device
 * marked or moved. The one something was done with stays, and without that the one of the rule. If both
 * have something done, both stay: neither mark is lost, and each can be taken back.
 */
function standing<Occurrence extends TaskOccurrence>({
  kept,
}: Pick<Series<Occurrence>, 'kept'>): readonly Occurrence[] {
  const ofRule = ({ id, taskId, series }: Occurrence) =>
    id === occurrenceId(taskId, 'day', series?.on ?? '')
  const former = kept.find((each) => !ofRule(each))
  const other = former && kept.find((each) => ofRule(each) && dayOf(each) === dayOf(former))
  if (!former || !other || (isPinned(former) && isPinned(other))) return kept
  const givesWay = isPinned(former) ? other : former
  return kept.filter((each) => each !== givesWay)
}

/** The occurrence of a day nothing was done with yet. */
export function computedOccurrence<Occurrence extends TaskOccurrence>(
  { task, rule }: Pick<Series<Occurrence>, 'task' | 'rule'>,
  day: string,
): Occurrence {
  return {
    ...task,
    id: occurrenceId(task.taskId, 'day', day),
    scheduledOn: day,
    plannedTime: ruleOn(rule, day).time,
    completed: false,
    completedAt: null,
    children: [],
    series: { on: day, rule },
  }
}

const inOrder = (a: TaskOccurrence, b: TaskOccurrence) =>
  (a.scheduledOn ?? '').localeCompare(b.scheduledOn ?? '') ||
  (dayOf(a) ?? '').localeCompare(dayOf(b) ?? '')

/**
 * The occurrences planned for the days from `from` to `through`: a day with an occurrence moved to it
 * has two.
 */
export function occurrencesBetween<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  from: string,
  through: string,
): Occurrence[] {
  const { rule } = series
  const kept = standing(series)
  const known = new Set(kept.map(dayOf))
  const computed = givenDays(rule, from, through)
    .filter((day) => !known.has(day))
    .map((day) => computedOccurrence(series, day))
  const there = kept.filter((each) => {
    const day = each.scheduledOn ?? ''
    return day >= from && day <= through && (isPinned(each) || givesDay(rule, dayOf(each) ?? ''))
  })
  return [...there, ...computed].sort(inOrder)
}

/**
 * The open occurrence of `today` or the nearest one after it, which stands for the series in the lists
 * of all days (MVP); null if there is none. The missed days before it are no debt.
 */
export function nearestOpen<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  today: string,
): Occurrence | null {
  const { rule } = series
  const kept = standing(series)
  const next = nextGivenDay(rule, today, new Set(kept.map((each) => dayOf(each) ?? '')))
  const open = kept.filter(
    (each) =>
      !each.completed &&
      (each.scheduledOn ?? '') >= today &&
      (isPinned(each) || givesDay(rule, dayOf(each) ?? '')),
  )
  const nearest = [...open, ...(next === null ? [] : [computedOccurrence(series, next)])]
  return nearest.sort(inOrder)[0] ?? null
}

/** The one occurrence that stands for the series where it has to have one, as in «Удалённые». */
export function currentOccurrence<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  today: string,
): Occurrence {
  return (
    nearestOpen(series, today) ??
    [...series.kept].sort(inOrder).at(-1) ??
    computedOccurrence(series, seriesStart(series.rule))
  )
}

/** The occurrences planned for a period that a list of it shows: the nearest open one and the pinned. */
export function shownWithin<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  from: string,
  through: string,
): Occurrence[] {
  const nearest = nearestOpen(series, from)
  return occurrencesBetween(series, from, through).filter(
    (each) => each.id === nearest?.id || isPinned(each),
  )
}

/** The repeat of an occurrence for «Расписание» and its icon; null for a one-off task. */
export const repeatOf = ({ series }: Pick<TaskOccurrence, 'series'>): Repeat | null =>
  series ? ruleOn(series.rule, series.on).repeat : null

/**
 * How a task repeats in words, for its icon and a screen reader: «Каждый день». Null for a one-off task
 * and for a repeat of a later version, which this one cannot name.
 */
export function repeatName(occurrence: Pick<TaskOccurrence, 'series'>): string | null {
  const repeat = repeatOf(occurrence)
  return repeat && repeatLabel(repeat.kind)
}

/** What a marked day of the grid says after its name. */
export const givenDayLabel = 'день повтора'

/** Whether «Расписание» marks `day` in its month: the rule of the series, or the one being chosen, gives it. */
export function isGiven(
  day: string,
  { series }: Pick<TaskOccurrence, 'series'>,
  chosen: Pick<TaskSchedule, 'day' | 'repeat'>,
): boolean {
  if (series) return givesDay(series.rule, day)
  return chosen.repeat != null && chosen.day !== null
    ? givesDay(newRule(chosen.day, chosen.repeat, null), day)
    : false
}
