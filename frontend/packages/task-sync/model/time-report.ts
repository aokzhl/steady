import { addDays } from './calendar-day.ts'
import { monthOf, shiftMonth } from './calendar.ts'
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

export type ReportRequest = {
  period: ReportPeriod
  /** Any day of the period. */
  day: string
  /** Only what this tool counted; null for all of them, also the earlier `timer`. */
  tool: SessionTool | null
}

export type ReportToolTime = { tool: TimeTool; seconds: number }

/** A task in «Сводка»; a subtask is a row of its own. */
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
  rows: ReportRow[]
  timeline: (ReportSession | ReportMark)[]
  /** What «Сводка» or «Хронология» without anything in it means, see `emptyReport`. */
  hasHistory: boolean
  /** Whether the views would have more in them without the tool chosen. */
  narrowed: Record<ReportView, boolean>
}

/** What a report is made of; there may be more around the period than belongs to it. */
export type ReportSource = {
  results: readonly TimeResult[]
  marks: readonly {
    id: string
    title: string
    parent: string | null
    completedAt: string
    /** The zone of the occurrence; null for the one of the device. */
    timeZone: string | null
  }[]
  /** The titles of the tasks this device has, with the one of the parent; also of the deleted ones. */
  titles: ReadonlyMap<string, { title: string; parent: string | null }>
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

/** The report of a period: what the results and the marks of `source` have in it. */
export function timeReport(
  { period, day, tool }: ReportRequest,
  { results, marks, titles, hasHistory, timeZone }: ReportSource,
): TimeReport {
  const { from, through } = reportDays(period, day)
  const ofPeriod = results.flatMap((result) => resultOfDays(result, from, through) ?? [])
  const counted = ofPeriod.filter(({ result }) => tool === null || result.tool === tool)
  const seconds = sumOf(counted.map((each) => each.seconds))
  /** The title of a task now, or the last one its results knew when the device has no such task. */
  const named = ({ owner, title }: TimeResult) =>
    (owner && titles.get(owner.task)) ?? { title, parent: null }

  /** A result without its task still has the title of it, and is not of the sessions without one. */
  const byTask = new Map<string, typeof counted>()
  for (const each of counted) {
    const { owner, title } = each.result
    const key = owner ? 'task ' + owner.task : 'title ' + (title ?? '')
    const known = byTask.get(key)
    if (known) known.push(each)
    else byTask.set(key, [each])
  }
  const rows = [...byTask.values()]
    .map((own): ReportRow => {
      const spent = sumOf(own.map((each) => each.seconds))
      const last = own.reduce((a, b) => (b.result.endedAt > a.result.endedAt ? b : a)).result
      return {
        task: last.owner?.task ?? null,
        ...named(last),
        seconds: spent,
        share: seconds === 0 ? 0 : spent / seconds,
        byTool: tools
          .map((each) => ({
            tool: each,
            seconds: sumOf(
              own.filter(({ result }) => result.tool === each).map((part) => part.seconds),
            ),
          }))
          .filter((each) => each.seconds > 0),
      }
    })
    .filter((row) => row.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds || (a.title ?? '').localeCompare(b.title ?? '', 'ru'))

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
  const ofMarks = marks.flatMap(({ id, title, parent, completedAt, ...mark }) => {
    const own = mark.timeZone ?? timeZone
    const at = clockAt(completedAt, own)
    if (at.day < from || at.day > through) return []
    const zone = otherClock(completedAt, own, timeZone)
    const entry = { kind: 'mark' as const, id, title, parent, at, zone }
    return [{ at: Date.parse(completedAt), entry }]
  })
  // A mark is of no tool.
  const shownMarks = tool === null ? ofMarks : []
  const others = ofPeriod.filter(({ result }) => tool !== null && result.tool !== tool)
  return {
    seconds,
    fullPomodoros: sumOf(counted.map((each) => each.fullPomodoros)),
    rows,
    timeline: [...sessions, ...shownMarks].sort((a, b) => a.at - b.at).map(({ entry }) => entry),
    hasHistory,
    narrowed: {
      summary: others.some((each) => each.seconds > 0),
      timeline: others.length > 0 || ofMarks.length > shownMarks.length,
    },
  }
}

/** Why a view of a report has nothing in it: nothing was ever counted, not in the period, or not by the tool. */
export type EmptyReport = 'history' | 'period' | 'filter'

/** Null when the view has something to show: «Хронология» also shows the marks alone. */
export function emptyReport(report: TimeReport, view: ReportView): EmptyReport | null {
  const shown = view === 'summary' ? report.rows : report.timeline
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
  filter: { title: 'Нет записей по выбранному фильтру', hint: 'Выберите другой инструмент.' },
  error: { title: 'Не удалось прочитать записи', hint: 'Данные на месте. Повторите попытку.' },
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
