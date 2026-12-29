import { isCalendarDay } from './calendar-day.ts'
import { isMonth } from './calendar.ts'
import { labelMatches, mainPeriods, morePeriods, noFilter, type ListFilter } from './list-filter.ts'
import { readIds } from './stored-ids.ts'
import { isListContext, isTaskList, type ListContext, type TaskList } from './task-lists.ts'
import type { StoredValue } from './task-tables.ts'
import {
  noReportFilter,
  reportGroups,
  reportPeriods,
  reportViews,
  type ReportFilter,
  type ReportGroup,
  type ReportPeriod,
  type ReportView,
} from './time-report.ts'
import type { SessionTool } from './time-session.ts'

/** A module of Steady with a place to return to. */
export type ViewModule = 'tasks' | 'calendar' | 'focus' | 'report'

/** A group of tasks without a day beside the month: `PeriodTasks` has their tasks. */
export type CalendarGroup = 'undated' | 'week'

/** Where the user is in the calendar. */
export type CalendarView = {
  /** The month on screen, `YYYY-MM`; null is the one of today, whatever day the place is opened on. */
  month: string | null
  /** The day chosen in it; null for none on the Mac, which shows the month, and today on the phone. */
  day: string | null
  /** «Показывать выполненные». */
  completed: boolean
  folded: readonly CalendarGroup[]
}

/** Where the user is in «Отчёт». */
export type ReportPlace = {
  period: ReportPeriod
  /** A day of the period on screen; null is the period of today, whatever day the place is opened on. */
  day: string | null
  view: ReportView
  /** What the rows of «Сводка» are of. */
  group: ReportGroup
} & ReportFilter

const periods = [...mainPeriods, ...morePeriods]
const viewModules: readonly ViewModule[] = ['tasks', 'calendar', 'focus', 'report']
const sessionTools: readonly SessionTool[] = ['pomodoro', 'stopwatch']
const calendarGroups: readonly CalendarGroup[] = ['undated', 'week']

/**
 * The place the user left a space at, which the next start returns to. A client restores the
 * parts its screen has: the phone only the list. A new part is a new column of `view_state` with its first value in `firstView`; `docs/task-sync.md` lists
 * every step. Pure: no database, no platform. `@steady/task-sync/view-state` exports it for every
 * client.
 */
export type ViewState = {
  module: ViewModule
  /** The open list: a shared one, or the list of a project or of a label. */
  list: ListContext
  /**
   * What narrows it, as the user chose it; `workingFilter` tells what of it works there. A period
   * is kept by its name, so «Завтра» is of the day the place is opened on.
   */
  filter: ListFilter
  /** The occurrence the user selected, which its list may no longer show; null for none. */
  occurrence: string | null
  sidebarHidden: boolean
  /** Whether the user closed the details beside the lists; the calendar opens its own each time. */
  detailsHidden: boolean
  /** The tasks whose subtasks show under them, by the ids of the tasks; see `childrenShown`. */
  expanded: readonly string[]
  calendar: CalendarView
  /** The tool «Фокус» starts without a session. */
  focusTool: SessionTool
  report: ReportPlace
  /** The open chat with the Assistant, whose messages the service keeps; null before the first one. */
  chat: string | null
  /**
   * What the service last told of the Assistant: whether the account of the beta has consented to it. It shows
   * before the service answers; null for an account that may not use it.
   */
  assistant: 'on' | 'off' | null
}

/** The place of the first run: Today with nothing selected. */
export const firstView: ViewState & { list: TaskList } = {
  module: 'tasks',
  list: 'today',
  filter: noFilter,
  occurrence: null,
  sidebarHidden: false,
  detailsHidden: false,
  expanded: [],
  calendar: { month: null, day: null, completed: false, folded: [] },
  focusTool: 'pomodoro',
  report: { period: 'week', day: null, view: 'summary', group: 'tasks', ...noReportFilter },
  chat: null,
  assistant: null,
}

/** The row of `view_state`; see `task-schema.ts`. */
export type StoredView = {
  module: string | null
  list: string | null
  project: string | null
  label: string | null
  period: string | null
  filter_labels: string | null
  filter_match: string | null
  occurrence: string | null
  sidebar_hidden: number | null
  details_hidden: number | null
  expanded: string | null
  calendar_month: string | null
  calendar_day: string | null
  calendar_completed: number | null
  calendar_folded: string | null
  focus_tool: string | null
  report_period: string | null
  report_day: string | null
  report_view: string | null
  report_tool: string | null
  report_group: string | null
  report_project: string | null
  report_labels: string | null
  report_match: string | null
  chat: string | null
  assistant: string | null
}

/**
 * The view state a stored row reads as. The first run has none and opens Today; so does a list
 * or a module only a later version knows.
 */
export function readView(row: StoredView | null): ViewState {
  if (!row) return firstView
  const module = viewModules.find((known) => known === row.module)
  return {
    module: module ?? firstView.module,
    list: readList(row),
    filter: {
      period: periods.find((known) => known === row.period) ?? noFilter.period,
      labels: readIds(row.filter_labels),
      match: labelMatches.find((known) => known === row.filter_match) ?? noFilter.match,
    },
    occurrence: row.occurrence,
    sidebarHidden: row.sidebar_hidden === null ? firstView.sidebarHidden : row.sidebar_hidden === 1,
    detailsHidden: row.details_hidden === 1,
    expanded: readIds(row.expanded),
    calendar: readCalendar(row),
    focusTool: sessionTools.find((known) => known === row.focus_tool) ?? firstView.focusTool,
    report: readReport(row),
    chat: row.chat,
    assistant: row.assistant === 'on' || row.assistant === 'off' ? row.assistant : null,
  }
}

function readReport({ report_day: day, ...row }: StoredView): ReportPlace {
  const { report: first } = firstView
  return {
    period: reportPeriods.find((known) => known === row.report_period) ?? first.period,
    day: day !== null && isCalendarDay(day) ? day : null,
    view: reportViews.find((known) => known === row.report_view) ?? first.view,
    group: reportGroups.find((known) => known === row.report_group) ?? first.group,
    tool: sessionTools.find((known) => known === row.report_tool) ?? null,
    project: row.report_project || null,
    labels: readIds(row.report_labels),
    match: labelMatches.find((known) => known === row.report_match) ?? first.match,
  }
}

function readCalendar(row: StoredView): CalendarView {
  const { calendar_month: month, calendar_day: day } = row
  const folded = readIds(row.calendar_folded)
  return {
    month: month !== null && isMonth(month) ? month : null,
    day: day !== null && isCalendarDay(day) ? day : null,
    completed: row.calendar_completed === 1,
    folded: calendarGroups.filter((group) => folded.includes(group)),
  }
}

function readList({ list, project, label }: StoredView): ListContext {
  if (project !== null) return { project }
  if (label !== null) return { label }
  return isTaskList(list) ? list : firstView.list
}

/** The columns a change of the view state writes: only of the parts it names. */
export function storedView(change: Partial<ViewState>): Record<string, StoredValue> {
  const { module, list, filter, occurrence, sidebarHidden, expanded, calendar, focusTool } = change
  const { report, detailsHidden, chat, assistant } = change
  if (module !== undefined && !viewModules.includes(module))
    throw new Error('Неизвестный раздел Steady.')
  if (focusTool !== undefined && !sessionTools.includes(focusTool))
    throw new Error('Неизвестный инструмент времени.')
  if (list !== undefined && !isListContext(list)) throw new Error('Неизвестный список задач.')
  if (calendar && calendar.month !== null && !isMonth(calendar.month))
    throw new Error('Месяц должен быть в формате ГГГГ-ММ.')
  if (calendar && calendar.day !== null && !isCalendarDay(calendar.day))
    throw new Error('Дата должна быть в формате ГГГГ-ММ-ДД.')
  if (report) {
    if (
      !reportPeriods.includes(report.period) ||
      !reportViews.includes(report.view) ||
      !reportGroups.includes(report.group) ||
      !labelMatches.includes(report.match)
    )
      throw new Error('Неизвестный вид отчёта.')
    if (report.tool !== null && !sessionTools.includes(report.tool))
      throw new Error('Неизвестный инструмент времени.')
    if (report.day !== null && !isCalendarDay(report.day))
      throw new Error('Дата должна быть в формате ГГГГ-ММ-ДД.')
  }
  return {
    ...(module !== undefined ? { module } : {}),
    // The shared list stays behind the project or the label, for a version that does not know them.
    ...(list === undefined
      ? {}
      : typeof list === 'string'
        ? { list, project: null, label: null }
        : { project: null, label: null, ...list }),
    ...(filter !== undefined
      ? {
          period: filter.period,
          filter_labels: JSON.stringify(filter.labels),
          filter_match: filter.match,
        }
      : {}),
    ...(occurrence !== undefined ? { occurrence } : {}),
    ...(sidebarHidden !== undefined ? { sidebar_hidden: sidebarHidden ? 1 : 0 } : {}),
    ...(detailsHidden !== undefined ? { details_hidden: detailsHidden ? 1 : 0 } : {}),
    ...(expanded !== undefined ? { expanded: JSON.stringify(expanded) } : {}),
    ...(calendar !== undefined
      ? {
          calendar_month: calendar.month,
          calendar_day: calendar.day,
          calendar_completed: calendar.completed ? 1 : 0,
          calendar_folded: JSON.stringify(calendar.folded),
        }
      : {}),
    ...(focusTool !== undefined ? { focus_tool: focusTool } : {}),
    ...(report !== undefined
      ? {
          report_period: report.period,
          report_day: report.day,
          report_view: report.view,
          report_tool: report.tool,
          report_group: report.group,
          report_project: report.project,
          report_labels: JSON.stringify(report.labels),
          report_match: report.match,
        }
      : {}),
    ...(chat !== undefined ? { chat } : {}),
    ...(assistant !== undefined ? { assistant } : {}),
  }
}
