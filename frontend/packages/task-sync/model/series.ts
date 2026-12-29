import { addDays, deviceDay, deviceDayAndTime } from './calendar-day.ts'
import { childOccurrenceId, occurrenceId, type SeriesSource } from './derived-id.ts'
import {
  changedRule,
  firstSource,
  givenDays,
  givesDay,
  givesSource,
  lastSource,
  mondayOf,
  newRule,
  nextGiven,
  readRule,
  repeatLabel,
  ruleOn,
  type Recurrence,
  type Repeat,
} from './recurrence.ts'
import { ofParent } from './subtask.ts'
import type { TaskOccurrence } from './task-schema.ts'
import type { TaskSchedule } from './task-schedule.ts'

// The occurrences of a repeating task (spec #141, «Выполнения»): the ones a device computes from the
// rule, and the ones it keeps because something was done with them. Pure: no database, no platform.
// `@steady/task-sync/series` exports it for every client.

/**
 * What an occurrence of a series is of: the day `on` its rule gives, or the week of the Monday `on`,
 * whatever day it was moved to, and the rule. The occurrence a task had before it became a series is
 * the first one.
 */
export type SeriesPlace = SeriesSource & { rule: Recurrence }

export { childPlace, occurrencePlace } from './derived-id.ts'

/** The most days `SpaceRequest.period` takes: the six weeks of the grid of a month. */
export const longestPeriod = 42

/** A subtask of a series as a task, apart from its occurrences, with the moment it was added. */
export type SeriesSubtask = TaskOccurrence & { createdAt: string | null }

/** A repeating task for the days a list needs. */
export type Series<Occurrence extends TaskOccurrence = TaskOccurrence> = {
  /** The task as an occurrence of its first day. */
  task: Occurrence
  rule: Recurrence
  /** The occurrences with a row that are of these days or planned for them. */
  kept: readonly Occurrence[]
  /** Its subtasks in the order they were added, the deleted ones too; see `withSubtasks`. */
  subtasks?: readonly SeriesSubtask[]
  /** Whether it ended and its last occurrence is listed as a one-off task, see `withoutLast`. */
  ended?: boolean
}

/** What an occurrence is of, also the last one of a series that ended; null for another task. */
const sourceOf = ({
  series,
  ended,
}: Pick<TaskOccurrence, 'series' | 'ended'>): SeriesPlace | null => series ?? ended ?? null

const sameSource = (a: SeriesSource | null, b: SeriesSource | null) =>
  a?.period === b?.period && a?.on === b?.on

/** The day an occurrence has while nobody chose another one: none for a week. */
const ownDay = ({ period, on }: SeriesSource) => (period === 'day' ? on : null)

/**
 * An occurrence of `source` as one of the series with `rule`. The time is the one of the rule. The last
 * one of a series that ended is a one-off task from then on: only `ended` tells what it was of, and a
 * skip another device made of its week means nothing any more.
 */
function placed<Occurrence extends TaskOccurrence>(
  rule: Recurrence,
  { period, on }: SeriesSource,
  occurrence: Occurrence,
): Occurrence {
  const place = { period, on, rule }
  const own = occurrence.scheduledOn ?? null
  const time = ruleOn(rule, place).time ?? occurrence.plannedTime ?? null
  // Only a week is skipped: the first day of a series that was of weeks before may still say so.
  const skipped = period === 'week' && (occurrence.skipped ?? false)
  if (sameSource(lastSource(rule), place))
    return { ...occurrence, skipped: false, plannedTime: own && time, series: null, ended: place }
  return {
    ...occurrence,
    skipped,
    scheduledOn: own ?? ownDay(place),
    plannedTime: time,
    series: place,
    ended: null,
  }
}

/**
 * An occurrence read from its row, as one of the series of its task, whose rule is the text `rule`:
 * `source` is what the row is of. One without it is the first one, which the task had before it became
 * a series; it keeps its own time under a rule without one, which another device may have set at the
 * same moment.
 */
export function placeOf<Occurrence extends TaskOccurrence>(
  text: unknown,
  source: { period: string | null; on: string | null },
  occurrence: Occurrence,
): Occurrence {
  const rule = readRule(text)
  if (rule === null || occurrence.parent) return occurrence
  if (source.on === null) {
    const first = firstSource(rule)
    return first ? placed(rule, first, occurrence) : occurrence
  }
  const period = source.period === 'week' ? 'week' : 'day'
  return placed(rule, { period, on: source.on }, { ...occurrence, plannedTime: null })
}

/** Whether an occurrence of a series has another day than its own: a week has none until one is chosen. */
function isMoved(occurrence: TaskOccurrence): boolean {
  const source = sourceOf(occurrence)
  return source !== null && (occurrence.scheduledOn ?? null) !== ownDay(source)
}

/**
 * Whether something was done with the occurrence itself: it is done, skipped or moved, or has time of a time
 * tool.
 */
export const isChosen = (occurrence: TaskOccurrence) =>
  occurrence.completed ||
  (occurrence.skipped ?? false) ||
  (occurrence.worked ?? false) ||
  isMoved(occurrence)

/**
 * Whether an occurrence stays whatever the rule gives: something was done with it, or with a subtask
 * for it, whose mark or time would be gone with it. Any other one is there only while the rule gives it.
 */
const isPinned = (occurrence: TaskOccurrence) =>
  isChosen(occurrence) ||
  (occurrence.children ?? []).some(({ completed, worked = false }) => completed || worked)

/** Whether an occurrence of a series shows: its rule gives it, or something was done with it. */
export function isShown(occurrence: TaskOccurrence): boolean {
  const { series } = occurrence
  return !series || isPinned(occurrence) || givesSource(series.rule, series)
}

/**
 * The kept occurrences without the ones that give way to another one of the same day or week. Two
 * devices that made a task repeat from different days leave two for one of them: the one the task had
 * before, which is the first one whatever rule Focus accepted, and the one of the rule, which the other
 * device marked or moved. The one something was done with stays, and without that the one of the rule.
 * If both have something done, both stay: neither mark is lost, and each can be taken back.
 */
function standing<Occurrence extends TaskOccurrence>({
  kept,
}: Pick<Series<Occurrence>, 'kept'>): readonly Occurrence[] {
  const former = kept.find((each) => {
    const source = sourceOf(each)
    return source !== null && each.id !== occurrenceId(each.taskId, source)
  })
  const other =
    former && kept.find((each) => each !== former && sameSource(sourceOf(each), sourceOf(former)))
  if (!former || !other || (isPinned(former) && isPinned(other))) return kept
  const givesWay = isPinned(former) ? other : former
  return kept.filter((each) => each !== givesWay)
}

/** The occurrence of a day or a week nothing was done with yet. */
export function computedOccurrence<Occurrence extends TaskOccurrence>(
  { task, rule }: Pick<Series<Occurrence>, 'task' | 'rule'>,
  source: SeriesSource,
): Occurrence {
  return placed(rule, source, {
    ...task,
    id: occurrenceId(task.taskId, source),
    scheduledOn: ownDay(source),
    plannedTime: null,
    completed: false,
    completedAt: null,
    skipped: false,
    children: [],
  })
}

/**
 * The occurrence a series ended with, which the lists take as a one-off task, and the series without it.
 * There are two if two devices did something with it before they knew the same rule. It has its
 * subtasks. None while the series goes on, and in «Удалённые», where one row stands for the task.
 */
export function withoutLast<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
): { last: readonly Occurrence[]; series: Series<Occurrence> } {
  const source = lastSource(series.rule)
  if (!source || (series.task.deletedAt ?? null) !== null) return { last: [], series }
  const own = standing(series).filter((each) => sameSource(sourceOf(each), source))
  return {
    last: (own.length > 0 ? own : [computedOccurrence(series, source)]).map((each) =>
      withSubtasks(series, each),
    ),
    series: { ...series, kept: series.kept.filter((each) => each.series), ended: true },
  }
}

/**
 * The occurrence of `source` with its subtasks, also one nothing was done with yet; null when the rule gives none
 * and nothing was done with it.
 */
export function occurrenceAt<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  source: SeriesSource,
): Occurrence | null {
  const own =
    standing(series).find((each) => sameSource(sourceOf(each), source)) ??
    computedOccurrence(series, source)
  return isShown(own) ? withSubtasks(series, own) : null
}

/** The last day an occurrence is of: its own, the Sunday of its week, or the later one it was moved to. */
function lastDayOf(occurrence: Pick<TaskOccurrence, 'series' | 'ended' | 'scheduledOn'>) {
  const { period, on } = sourceOf(occurrence) ?? { period: 'day', on: '' }
  const own = period === 'week' ? addDays(on, 6) : on
  const planned = occurrence.scheduledOn ?? ''
  return planned > own ? planned : own
}

/**
 * Whether an occurrence takes a subtask added at the moment `createdAt`: the current open one and the
 * later ones do, the ones that were over or done by then do not (Q5 (#136) (г)). The last one of a series
 * that ended is a one-off task, which has them all: they show nowhere else.
 */
function takesSubtask(occurrence: TaskOccurrence, createdAt: string | null) {
  if (createdAt === null || occurrence.ended) return true
  if (occurrence.completed && (occurrence.completedAt ?? createdAt) < createdAt) return false
  const last = lastDayOf(occurrence)
  // No time zone is further than a day from UTC; the exact day takes the locale of the device.
  const [before, after] = [-1, 1].map((count) => addDays(createdAt.slice(0, 10), count))
  if (last > after! || last < before!) return last > after!
  return last >= (deviceDay(createdAt) ?? '')
}

/** The occurrence of a subtask of a series for `parent`, which nothing was done with yet. */
export function computedChild<Child extends TaskOccurrence>(child: Child, parent: TaskOccurrence) {
  const id = childOccurrenceId(child.taskId, parent.id)
  return ofParent({ ...child, id, completed: false, completedAt: null, skipped: false }, parent)
}

/**
 * An occurrence of a series with the subtasks it has: each one with a mark of its own for this
 * occurrence, from its row or not done yet. `occurrence.children` are the ones with a row.
 */
export function withSubtasks<Occurrence extends TaskOccurrence>(
  { subtasks = [] }: Pick<Series, 'subtasks'>,
  occurrence: Occurrence,
): Occurrence {
  if (subtasks.length === 0) return occurrence
  const stored = new Map((occurrence.children ?? []).map((child) => [child.taskId, child]))
  const children = subtasks.flatMap(({ createdAt, ...child }) => {
    const own = stored.get(child.taskId)
    if (own) return [own]
    const isGone = (child.deletedAt ?? null) !== null
    return !isGone && takesSubtask(occurrence, createdAt) ? [computedChild(child, occurrence)] : []
  })
  return { ...occurrence, children }
}

/** The subtasks of a series deleted by themselves, each once, with the occurrence they show with. */
export const deletedSubtasks = (
  { subtasks = [] }: Pick<Series, 'subtasks'>,
  occurrence: TaskOccurrence,
): SeriesSubtask[] =>
  subtasks
    .filter(({ deletedAt = null }) => deletedAt !== null)
    .map((child) => computedChild(child, occurrence))

/**
 * What the details tell under the field of a new subtask where it will not show; null where it will.
 * `today` is the local day.
 */
export function newSubtaskNote(
  occurrence: Pick<TaskOccurrence, 'series' | 'ended' | 'scheduledOn' | 'completed'>,
  today: string,
): string | null {
  const { series, completed } = occurrence
  if (!series || (!completed && lastDayOf(occurrence) >= today)) return null
  return 'Новая подзадача появится у текущего открытого выполнения и следующих.'
}

/** Where an occurrence is among the ones of its series; a week whose day is not chosen ends it. */
function order({ scheduledOn = null, series }: TaskOccurrence) {
  return scheduledOn ?? (series ? addDays(series.on, 6) : '')
}

const inOrder = (a: TaskOccurrence, b: TaskOccurrence) =>
  order(a).localeCompare(order(b)) || (sourceOf(a)?.on ?? '').localeCompare(sourceOf(b)?.on ?? '')

/** The sources of one kind among the kept occurrences. */
const keptOn = (kept: readonly TaskOccurrence[], period: SeriesSource['period']) =>
  new Set(
    kept.flatMap((each) => {
      const source = sourceOf(each)
      return source?.period === period ? [source.on] : []
    }),
  )

/**
 * The occurrences planned for the days from `from` to `through`: a day with an occurrence moved to it
 * has two. A week whose day is not chosen is on none of them, see `undatedWeek`.
 */
export function occurrencesBetween<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  from: string,
  through: string,
): Occurrence[] {
  const { rule } = series
  const kept = standing(series)
  const known = keptOn(kept, 'day')
  const computed = givenDays(rule, from, through)
    .filter((on) => !known.has(on))
    .map((on) => computedOccurrence(series, { period: 'day', on }))
  const there = kept.filter((each) => {
    const day = each.scheduledOn ?? ''
    return day >= from && day <= through && isShown(each)
  })
  return [...there, ...computed].sort(inOrder)
}

/** The kept occurrences of the week of `today`. */
const ofWeek = <Occurrence extends TaskOccurrence>(series: Series<Occurrence>, today: string) =>
  standing(series).filter((each) =>
    sameSource(sourceOf(each), { period: 'week', on: mondayOf(today) }),
  )

/** Whether an occurrence of a week was marked on another day than `today`. */
const isDoneBefore = ({ completed, completedAt }: TaskOccurrence, today: string) =>
  completed && !!completedAt && deviceDayAndTime(completedAt)?.day !== today

/**
 * The occurrence of the week of `today` whose day is not chosen: open, skipped, or done today. On the
 * other days of the week a done one is only in «Выполненные». Null if there is none.
 */
export function undatedWeek<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  today: string,
): Occurrence | null {
  const source: SeriesSource = { period: 'week', on: mondayOf(today) }
  const own = ofWeek(series, today)
  if (own.length === 0)
    return givesSource(series.rule, source) ? computedOccurrence(series, source) : null
  return (
    own.find(
      (each) => (each.scheduledOn ?? null) === null && isShown(each) && !isDoneBefore(each, today),
    ) ?? null
  )
}

/**
 * The occurrence of the week of `today` whose chosen day has passed: it can be done until Sunday, so
 * Today has it as the one without a day. Null if there is none.
 */
export function passedWeek<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  today: string,
): Occurrence | null {
  return (
    ofWeek(series, today).find(
      (each) => (each.scheduledOn ?? today) < today && isShown(each) && !isDoneBefore(each, today),
    ) ?? null
  )
}

/** The last day an occurrence can still be done on without being missed. */
export const until = ({ scheduledOn = null, series }: TaskOccurrence) => {
  const day = scheduledOn ?? ''
  const end = series?.period === 'week' ? addDays(series.on, 6) : ''
  return day > end ? day : end
}

/**
 * The open occurrence of `today` or the nearest one after it, which stands for the series in the lists
 * of all days (MVP); null if there is none. A week is open until its Sunday, whatever day was chosen.
 * The missed ones before it are no debt.
 */
export function nearestOpen<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  today: string,
): Occurrence | null {
  const { rule } = series
  const kept = standing(series)
  const next = (['day', 'week'] as const).flatMap((period) => {
    const on = nextGiven(rule, period, today, keptOn(kept, period))
    return on === null ? [] : [computedOccurrence(series, { period, on })]
  })
  const open = kept.filter(
    (each) => !each.completed && !each.skipped && until(each) >= today && isShown(each),
  )
  return [...open, ...next].sort(inOrder)[0] ?? null
}

/** The one occurrence that stands for the series where it has to have one, as in «Удалённые». */
export function currentOccurrence<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  today: string,
): Occurrence {
  const last = lastSource(series.rule)
  const own = series.kept.filter((each) => last && sameSource(sourceOf(each), last))
  return (
    nearestOpen(series, today) ??
    own[0] ??
    (last && computedOccurrence(series, last)) ??
    [...series.kept].sort(inOrder).at(-1) ??
    computedOccurrence(series, firstSource(series.rule) ?? { period: 'day', on: today })
  )
}

/**
 * The occurrences planned for a period that a list of it shows: the nearest open one that has a day in
 * it, and the done, skipped and moved ones.
 */
export function shownWithin<Occurrence extends TaskOccurrence>(
  series: Series<Occurrence>,
  from: string,
  through: string,
): Occurrence[] {
  const within = occurrencesBetween(series, from, through)
  const nearest = within.find((each) => !each.completed && !each.skipped)
  return within.filter((each) => each === nearest || isChosen(each))
}

/**
 * What `scheduleChipLabel` tells of a task that is not created yet: «Раз в неделю» takes only the week of
 * its day (Q10 (#136)).
 */
export function plannedFor({ day, plannedTime, repeat }: TaskSchedule): {
  day: string | null
  series: SeriesPlace | null
} {
  const rule = day !== null && repeat?.kind === 'weekly' ? newRule(day, repeat, plannedTime) : []
  const source = firstSource(rule)
  return source ? { day: null, series: { ...source, rule } } : { day, series: null }
}

/** The repeat of an occurrence for «Расписание» and its icon; null for a one-off task. */
export const repeatOf = ({ series }: Pick<TaskOccurrence, 'series'>): Repeat | null =>
  series ? ruleOn(series.rule, series).repeat : null

/**
 * How a task repeats in words, for its icon and a screen reader: «Каждый день». Null for a one-off task
 * and for a repeat of a later version, which this one cannot name.
 */
export function repeatName(occurrence: Pick<TaskOccurrence, 'series'>): string | null {
  const repeat = repeatOf(occurrence)
  return repeat && repeatLabel(repeat.kind)
}

/**
 * Whether an occurrence is of a week: it may be skipped, and its day may be left open. A subtask of one
 * is not by itself.
 */
export const isOfWeek = ({
  series,
  parent = null,
}: Pick<TaskOccurrence, 'series' | 'parent'>): boolean =>
  series?.period === 'week' && parent === null

/** What a marked day of the grid says after its name. */
export const givenDayLabel = 'день повтора'

/**
 * Whether «Расписание» marks `day` in its month: the rule gives it, as it will be with the time and the
 * repeat being chosen. No day is the one of a week.
 */
export function isGiven(
  day: string,
  { series }: Pick<TaskOccurrence, 'series'>,
  chosen: Pick<TaskSchedule, 'day' | 'repeat'>,
): boolean {
  if (series) {
    const { repeat, time } = ruleOn(series.rule, series)
    const rule =
      chosen.repeat === undefined || (chosen.repeat === null && repeat === null)
        ? series.rule
        : changedRule(series.rule, series, { repeat: chosen.repeat, time })
    return givesDay(rule, day)
  }
  return chosen.repeat != null && chosen.day !== null
    ? givesDay(newRule(chosen.day, chosen.repeat, null), day)
    : false
}
