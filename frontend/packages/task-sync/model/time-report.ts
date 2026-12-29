import { addDays } from './calendar-day.ts'
import { dayTitle, monthOf, shiftMonth } from './calendar.ts'
import { counted as countOf } from './counted.ts'
import type { LabelMatch } from './list-filter.ts'
import { projectLabel, type ProjectColor, type TaskProject } from './project.ts'
import { mondayOf } from './recurrence.ts'
import { dayAndMonth } from './task-row.ts'
import {
  timeToolName,
  type ResultDelivery,
  type TimeResult,
  type TimeTool,
} from './time-results.ts'
import type { SessionTool } from './time-session.ts'
import { clockAt, dayIn, otherClock, workByDay } from './zone-days.ts'

// «Отчёт» (spec #144): what the time tools counted in a day, a week or a month, by tasks and in the order
// of time. Each result belongs to the days of the zone its session began in. Pure: no database, no
// platform. `@steady/task-sync/time-report` exports it for every client.

export const reportPeriods = ['day', 'week', 'month'] as const
export type ReportPeriod = (typeof reportPeriods)[number]
/** «Сводка» and «Хронология». */
export const reportViews = ['summary', 'timeline'] as const
export type ReportView = (typeof reportViews)[number]

/** What a row of «Сводка» is of. */
export const reportGroups = ['tasks', 'projects', 'tools'] as const
export type ReportGroup = (typeof reportGroups)[number]
export const reportGroupNames: Record<ReportGroup, string> = {
  tasks: 'Задачи',
  projects: 'Проекты',
  tools: 'Инструменты',
}

/** `ReportFilter.project` of the tasks without one, «Входящие». */
export const inboxProject = 'inbox'

/** What narrows a report. The tasks have the project, the labels and the parent they have now. */
export type ReportFilter = {
  /** Only what this tool counted; null for all of them, also the earlier `timer`. */
  tool: SessionTool | null
  /** The id of a project, or `inboxProject`; null is «Все проекты». A subtask is of the project of its parent. */
  project: string | null
  /** The labels a task, or a subtask itself, needs any or all of, by their ids; none narrow nothing. */
  labels: readonly string[]
  match: LabelMatch
}
export const noReportFilter: ReportFilter = { tool: null, project: null, labels: [], match: 'any' }

export type ReportRequest = {
  period: ReportPeriod
  /** Any day of the period. */
  day: string
  /**
   * Whether a project the space does not have yet has nothing in it, as for its own summary; without it such a
   * project narrows nothing, as the choice of a report that is not there any more.
   */
  strict?: boolean
} & Pick<ReportFilter, 'tool'> &
  Partial<ReportFilter>

export type ReportToolTime = { tool: TimeTool; seconds: number }

/** What a subtask took, under its task. */
export type ReportRow = {
  /** Null for the sessions without a task, and for a task undone on another device, which left its title. */
  task: string | null
  /** Null is «Без задачи». */
  title: string | null
  /** The title of the task a subtask belongs to. */
  parent: string | null
  seconds: number
  /** Its part of the active time of the period, from 0 to 1. */
  share: number
  byTool: ReportToolTime[]
}

/** A row of «Сводка»; the ones of a group add up to the whole of the report. */
export type ReportGroupRow = {
  /** Different for every row of its group. */
  key: string
  /** «Без задачи» for the sessions without one, also among the projects. */
  title: string
  /** The dot of a project; null for another row. */
  project: { color: ProjectColor | null; archived: boolean } | null
  /** With the subtasks, for a task. */
  seconds: number
  /** Its part of the active time of the report, from 0 to 1. */
  share: number
  byTool: ReportToolTime[]
  /** The subtasks of a task with time of their own, which the row counts already. */
  children: ReportRow[]
}

type ClockMoment = { day: string; time: string }

/** A session in «Хронология», by the clock of the zone it began in. */
export type ReportSession = {
  kind: 'session'
  id: string
  title: string | null
  parent: string | null
  tool: TimeTool
  from: ClockMoment
  until: ClockMoment
  /** The zone of these moments when the clock of the device shows others: «UTC−5». */
  zone: string | null
  /** Its active time in the period; less than `activeSeconds` when it goes over the edge of the period. */
  seconds: number
  activeSeconds: number
  breakSeconds: number
  pauseSeconds: number
  /** Whether Focus has it, see `deliveryNote`. */
  delivery: ResultDelivery
}

/** The moment a task was marked done, which has no duration. */
export type ReportMark = {
  kind: 'mark'
  id: string
  title: string
  parent: string | null
  at: ClockMoment
  /** As in `ReportSession`. */
  zone: string | null
}

export type TimeReport = {
  /** The active time of the period: without breaks and pauses. */
  seconds: number
  /** The full pomodoros of the sessions that ended in the period. */
  fullPomodoros: number
  /** «Сводка» by tasks, projects and tools. */
  groups: Record<ReportGroup, ReportGroupRow[]>
  timeline: (ReportSession | ReportMark)[]
  /** What «Сводка» or «Хронология» without anything in it means, see `emptyReport`. */
  hasHistory: boolean
  /** Whether the views would have more in them without the filter. */
  narrowed: Record<ReportView, boolean>
}

/** A task as it is now, also a deleted one. */
export type ReportTask = {
  title: string
  parent: { task: string; title: string } | null
  /** The id of the project, of the parent for a subtask. */
  project: string | null
  labels: readonly string[]
}

/** What a report is made of; there may be more around the period than belongs to it. */
export type ReportSource = {
  results: readonly TimeResult[]
  marks: readonly {
    id: string
    title: string
    parent: string | null
    project: string | null
    labels: readonly string[]
    completedAt: string
    /** The zone of the occurrence; null for the one of the device. */
    timeZone: string | null
  }[]
  /** The tasks of the results this device has. */
  tasks: ReadonlyMap<string, ReportTask>
  /** Every project of the space, archived ones too, and every label, by their ids. */
  projects: ReadonlyMap<string, Pick<TaskProject, 'name' | 'color' | 'archived'>>
  labels: ReadonlySet<string>
  /** Whether there is any result at all. */
  hasHistory: boolean
  /** The zone of the device. */
  timeZone: string
}

const tools: readonly TimeTool[] = ['pomodoro', 'stopwatch', 'timer']

/** The first and the last day of the period `day` is in; a week begins on Monday. */
export function reportDays(period: ReportPeriod, day: string): { from: string; through: string } {
  if (period === 'day') return { from: day, through: day }
  if (period === 'week') return { from: mondayOf(day), through: addDays(mondayOf(day), 6) }
  const month = monthOf(day)
  return { from: month + '-01', through: addDays(shiftMonth(month, 1) + '-01', -1) }
}

/** The first day of the period `count` periods after the one of `day`, before it for a negative count. */
export function shiftReport(period: ReportPeriod, day: string, count: number): string {
  const { from } = reportDays(period, day)
  if (period === 'month') return shiftMonth(monthOf(day), count) + '-01'
  return addDays(from, count * (period === 'week' ? 7 : 1))
}

const hour = 3_600_000
/**
 * The moments every result and mark of the days `from`–`through` is between, whatever its zone: the clocks
 * of the zones go from 12 hours behind UTC to 14 ahead of it. What is over the edges is left out by
 * `timeReport`.
 */
export function daysInAnyZone(from: string, through: string): { from: string; until: string } {
  const [first, end] = [Date.parse(from), Date.parse(addDays(through, 1))]
  return {
    from: new Date(first - 14 * hour).toISOString(),
    until: new Date(end + 12 * hour).toISOString(),
  }
}

const sumOf = (parts: Iterable<number>) => [...parts].reduce((sum, part) => sum + part, 0)

/** The time of the breaks and of the pauses in a session, in whole seconds. */
function restOf({ startedAt, endedAt, segments }: TimeResult) {
  const msOf = (kind: 'work' | 'break') =>
    sumOf(
      segments
        .filter((segment) => segment.kind === kind)
        .map((segment) => Date.parse(segment.endedAt) - Date.parse(segment.startedAt)),
    )
  const breaks = msOf('break')
  const pauses = Date.parse(endedAt) - Date.parse(startedAt) - msOf('work') - breaks
  return {
    breakSeconds: Math.floor(breaks / 1000),
    pauseSeconds: Math.max(0, Math.floor(pauses / 1000)),
  }
}

type DayResult = Pick<TimeResult, 'segments' | 'endedAt' | 'timeZone' | 'fullPomodoros'>

/** What the days `from`–`through` have of a result; null when it is not of them. */
export function resultOfDays<Result extends DayResult>(
  result: Result,
  from: string,
  through: string,
) {
  const isIn = (day: string) => day >= from && day <= through
  const seconds = sumOf(
    [...workByDay(result)].filter(([day]) => isIn(day)).map(([, worked]) => worked),
  )
  // The pomodoros of a session over midnight are of the day it ended on.
  const ended = isIn(dayIn(Date.parse(result.endedAt), result.timeZone))
  if (seconds === 0 && !ended) return null
  return { result, seconds, fullPomodoros: ended ? result.fullPomodoros : 0 }
}

/**
 * The part of a filter that works: without a project or labels the space does not have, as a label deleted
 * meanwhile. The same filter is returned when all of it works.
 */
export function workingReport<Filter extends Pick<ReportFilter, 'project' | 'labels'>>(
  filter: Filter,
  projects: readonly { id: string }[],
  labels: readonly { id: string }[],
): Filter {
  return working(
    filter,
    (id) => projects.some((project) => project.id === id),
    (id) => labels.some((label) => label.id === id),
  )
}

function working<Filter extends Pick<ReportFilter, 'project' | 'labels'>>(
  filter: Filter,
  hasProject: (id: string) => boolean,
  hasLabel: (id: string) => boolean,
): Filter {
  const { project } = filter
  const labels = filter.labels.filter(hasLabel)
  const isKnown = project === null || project === inboxProject || hasProject(project)
  if (isKnown && labels.length === filter.labels.length) return filter
  return { ...filter, project: isKnown ? project : null, labels }
}

/** Whether a task with these labels has the chosen ones: once, however many of them it has. */
const hasChosen = (own: readonly string[], { labels, match }: ReportFilter) =>
  labels.length === 0 ||
  (match === 'all'
    ? labels.every((label) => own.includes(label))
    : labels.some((label) => own.includes(label)))

type Counted = { result: TimeResult; seconds: number; fullPomodoros: number }

const secondsOf = (parts: readonly Counted[]) => sumOf(parts.map((each) => each.seconds))
const toolsOf = (parts: readonly Counted[]): ReportToolTime[] =>
  tools
    .map((tool) => ({
      tool,
      seconds: secondsOf(parts.filter(({ result }) => result.tool === tool)),
    }))
    .filter((each) => each.seconds > 0)

/** The parts by what `keyOf` gives, in the order of the first of each. */
function grouped(parts: readonly Counted[], keyOf: (result: TimeResult) => string) {
  const groups = new Map<string, Counted[]>()
  for (const each of parts) {
    const key = keyOf(each.result)
    const known = groups.get(key)
    if (known) known.push(each)
    else groups.set(key, [each])
  }
  return groups
}

type Timed = { seconds: number; title: string | null }
const longestFirst = (a: Timed, b: Timed) =>
  b.seconds - a.seconds || (a.title ?? '').localeCompare(b.title ?? '', 'ru')

const withoutTask = 'Без задачи'

/** The report of a period: what the results and the marks of `source` have in it. */
export function timeReport(
  { period, day, strict = false, ...asked }: ReportRequest,
  { results, marks, tasks, projects, labels, hasHistory, timeZone }: ReportSource,
): TimeReport {
  const filter = working(
    { ...noReportFilter, ...asked },
    (id) => strict || projects.has(id),
    (id) => labels.has(id),
  )
  const { tool } = filter
  const { from, through } = reportDays(period, day)
  const ofPeriod = results.flatMap((result) => resultOfDays(result, from, through) ?? [])
  /** Whether something of a task is in the report; nothing without a task is, once the tasks are narrowed. */
  const isOf = (task: Pick<ReportTask, 'project' | 'labels'> | undefined) => {
    const { project } = filter
    if (project === null && filter.labels.length === 0) return true
    if (!task || !hasChosen(task.labels, filter)) return false
    // A project that is not here yet is as in the lists: the task shows without one.
    const own = task.project !== null && projects.has(task.project) ? task.project : inboxProject
    return project === null || own === project
  }
  const taskOf = ({ owner }: TimeResult) => (owner ? tasks.get(owner.task) : undefined)
  const isCounted = ({ result }: Counted) =>
    (tool === null || result.tool === tool) && isOf(taskOf(result))
  const counted = ofPeriod.filter(isCounted)
  const seconds = secondsOf(counted)
  /** The title of a task now, or the last one its results knew when the device has no such task. */
  const named = (result: TimeResult) => {
    const task = taskOf(result)
    if (!task) return { title: result.title, parent: null }
    return { title: task.title, parent: task.parent?.title ?? null }
  }
  const lastOf = (parts: readonly Counted[]) =>
    parts.reduce((a, b) => (b.result.endedAt > a.result.endedAt ? b : a)).result
  const timeOf = (parts: readonly Counted[]) => {
    const spent = secondsOf(parts)
    return {
      seconds: spent,
      share: seconds === 0 ? 0 : spent / seconds,
      byTool: toolsOf(parts),
    }
  }

  /** A result without its task still has the title of it, and is not of the sessions without one. */
  const ownKey = ({ owner, title }: TimeResult) =>
    owner ? 'task ' + owner.task : title === null ? 'none' : 'title ' + title
  const rowOf = (parts: readonly Counted[]): ReportRow => {
    const last = lastOf(parts)
    return { task: last.owner?.task ?? null, ...named(last), ...timeOf(parts) }
  }
  const rowsOf = (parts: readonly Counted[]) =>
    [...grouped(parts, ownKey).values()]
      .map(rowOf)
      .filter((row) => row.seconds > 0)
      .sort(longestFirst)

  const groupsOf = (
    keyOf: (result: TimeResult) => string,
    describe: (parts: readonly Counted[], key: string) => Partial<ReportGroupRow>,
  ) =>
    [...grouped(counted, keyOf)]
      .map(([key, parts]): ReportGroupRow => ({
        ...{ key, title: withoutTask, project: null, children: [] },
        ...timeOf(parts),
        ...describe(parts, key),
      }))
      .filter((row) => row.seconds > 0)
      .sort(longestFirst)
  const groups: TimeReport['groups'] = {
    tasks: groupsOf(
      (result) => {
        const parent = taskOf(result)?.parent
        return parent ? 'task ' + parent.task : ownKey(result)
      },
      (parts) => {
        const last = lastOf(parts)
        const { title, parent } = named(last)
        const children = parts.filter(({ result }) => taskOf(result)?.parent)
        return { title: parent ?? title ?? withoutTask, children: rowsOf(children) }
      },
    ),
    projects: groupsOf(
      (result) => {
        const task = taskOf(result)
        if (!task) return 'none'
        return task.project !== null && projects.has(task.project) ? task.project : inboxProject
      },
      (_parts, key) => {
        const project = projects.get(key)
        if (!project) return key === inboxProject ? { title: 'Входящие' } : {}
        const { name, color, archived } = project
        return { title: name, project: { color, archived } }
      },
    ),
    tools: groupsOf(
      ({ tool }) => tool,
      ([part]) => ({ title: timeToolName(part!.result.tool) }),
    ),
  }

  const sessions = counted.map(({ result, seconds: spent }) => ({
    at: Date.parse(result.startedAt),
    entry: {
      kind: 'session' as const,
      id: result.id,
      ...named(result),
      tool: result.tool,
      from: clockAt(result.startedAt, result.timeZone),
      until: clockAt(result.endedAt, result.timeZone),
      zone:
        otherClock(result.startedAt, result.timeZone, timeZone) ??
        otherClock(result.endedAt, result.timeZone, timeZone),
      seconds: spent,
      activeSeconds: result.activeSeconds,
      ...restOf(result),
      delivery: result.delivery,
    },
  }))
  const ofMarks = marks.flatMap((mark) => {
    const { id, title, parent, completedAt } = mark
    const own = mark.timeZone ?? timeZone
    const at = clockAt(completedAt, own)
    if (at.day < from || at.day > through) return []
    const zone = otherClock(completedAt, own, timeZone)
    const entry = { kind: 'mark' as const, id, title, parent, at, zone }
    return [{ at: Date.parse(completedAt), entry, isShown: tool === null && isOf(mark) }]
  })
  // A mark is of no tool.
  const shownMarks = ofMarks.filter(({ isShown }) => isShown)
  const others = ofPeriod.filter((each) => !isCounted(each))
  return {
    seconds,
    fullPomodoros: sumOf(counted.map((each) => each.fullPomodoros)),
    groups,
    timeline: [...sessions, ...shownMarks].sort((a, b) => a.at - b.at).map(({ entry }) => entry),
    hasHistory,
    narrowed: {
      summary: others.some((each) => each.seconds > 0),
      timeline: others.length > 0 || ofMarks.length > shownMarks.length,
    },
  }
}

/** Why a view of a report has nothing in it: nothing was ever counted, not in the period, or not of the filter. */
export type EmptyReport = 'history' | 'period' | 'filter'

/** Null when the view has something to show: «Хронология» also shows the marks alone. */
export function emptyReport(report: TimeReport, view: ReportView): EmptyReport | null {
  const shown = view === 'summary' ? report.groups.tasks : report.timeline
  if (shown.length > 0) return null
  if (!report.hasHistory) return 'history'
  return report.narrowed[view] ? 'filter' : 'period'
}

/** What an empty view, or one that could not be read, tells, the same on every client. */
export const reportNotes: Record<EmptyReport | 'error', { title: string; hint: string }> = {
  history: {
    title: 'Записей пока нет',
    hint: 'Запустите помодоро или секундомер у задачи — время появится здесь.',
  },
  period: {
    title: 'За этот период записей нет',
    hint: 'Перейдите к другому периоду стрелками или нажмите «Сегодня».',
  },
  filter: {
    title: 'Нет записей по выбранным фильтрам',
    hint: 'Измените проект, метки или инструмент.',
  },
  error: { title: 'Не удалось прочитать записи', hint: 'Данные на месте. Повторите попытку.' },
}

/** What the choice of a project shows: «Все проекты», «Входящие», «Студия», «Дом · в архиве». */
export function reportProjectLabel(
  project: string | null,
  projects: readonly Pick<TaskProject, 'id' | 'name' | 'archived'>[],
): string {
  if (project === inboxProject) return 'Входящие'
  const known = projects.find(({ id }) => id === project)
  if (!known) return 'Все проекты'
  return projectLabel(known)
}

/** The report whose whole is told over the list of a project: the week of `today`. */
export const projectWeek = (project: string, today: string): ReportRequest => ({
  ...{ period: 'week', day: today, tool: null, project, strict: true },
})

const fullPomodoros = countOf('полный помодоро', 'полных помодоро', 'полных помодоро')

/** «За неделю: 2 ч 15 мин · 3 полных помодоро»; «За неделю записей нет». */
export function projectWeekLabel(report: Pick<TimeReport, 'seconds' | 'fullPomodoros'>): string {
  const { seconds, fullPomodoros: full } = report
  if (seconds === 0) return 'За неделю записей нет'
  return `За неделю: ${lower(seconds)}` + (full > 0 ? ' · ' + fullPomodoros(full) : '')
}

/** «1 ч 15 мин», «50 мин», «2 ч»; «Меньше минуты» and «0 мин». */
export function durationLabel(seconds: number): string {
  if (seconds === 0) return '0 мин'
  if (seconds < 60) return 'Меньше минуты'
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60)]
  return [hours > 0 && `${hours} ч`, minutes > 0 && `${minutes} мин`].filter(Boolean).join(' ')
}

/** The days of a period: «16 нояб.», «16 нояб. — 22 нояб.». */
export function reportRangeLabel(period: ReportPeriod, day: string, today: string): string {
  const { from, through } = reportDays(period, day)
  const first = dayAndMonth(from, today)
  return from === through ? first : `${first} — ${dayAndMonth(through, today)}`
}

/**
 * The days of a report in a title: «16–20 ноября», «28 декабря – 3 января 2027», «20 ноября» for a day. The year
 * is told where it is not the one of `today`.
 */
export function reportDaysTitle(from: string, through: string, today: string): string {
  const last = dayTitle(through, today)
  if (from === through) return last
  const isOfMonth = monthOf(from) === monthOf(through)
  if (isOfMonth) return `${Number(from.slice(8))}–${last}`
  return `${dayTitle(from, from.slice(0, 4) === through.slice(0, 4) ? through : today)} – ${last}`
}

/** The tools of a row: «Помодоро 1 ч 15 мин · Секундомер 50 мин». */
export const byToolLabel = (byTool: readonly ReportToolTime[]): string =>
  byTool.map(({ tool, seconds }) => `${timeToolName(tool)} ${lower(seconds)}`).join(' · ')

/** The same inside of a line: «меньше минуты». */
const lower = (seconds: number) => durationLabel(seconds).replace('Меньше', 'меньше')

/**
 * When a session was: «17 нояб. · 10:00 — 10:57 · Помодоро», with the day of its end if it is another one and
 * with its zone if the device has another: «24 дек. · 22:00 — 22:05, UTC−5 · Секундомер».
 */
export function sessionLabel(
  { from, until, zone, tool }: Pick<ReportSession, 'from' | 'until' | 'zone' | 'tool'>,
  today: string,
): string {
  const end =
    until.day === from.day ? until.time : `${dayAndMonth(until.day, today)}, ${until.time}`
  return `${dayAndMonth(from.day, today)} · ${from.time} — ${end}${zoneNote(zone)} · ${timeToolName(tool)}`
}

/**
 * The breaks and the pauses of a session, «Отдых 5 мин · пауза 2 мин», and the whole of one of which only a
 * part is in the period, «всего 20 мин»; null for none.
 */
export function sessionRestLabel({
  seconds,
  activeSeconds,
  breakSeconds,
  pauseSeconds,
}: Pick<ReportSession, 'seconds' | 'activeSeconds' | 'breakSeconds' | 'pauseSeconds'>):
  | string
  | null {
  const parts = [
    breakSeconds > 0 && 'Отдых ' + lower(breakSeconds),
    pauseSeconds > 0 && 'пауза ' + lower(pauseSeconds),
    seconds < activeSeconds && 'всего ' + lower(activeSeconds),
  ].filter(Boolean)
  return parts.length === 0 ? null : parts.join(' · ')
}

const zoneNote = (zone: string | null) => (zone === null ? '' : ', ' + zone)

/** «20 нояб. · 09:40 · выполнено», with the zone as in `sessionLabel`. */
export const markLabel = ({ at, zone }: Pick<ReportMark, 'at' | 'zone'>, today: string): string =>
  `${dayAndMonth(at.day, today)} · ${at.time}${zoneNote(zone)} · выполнено`
