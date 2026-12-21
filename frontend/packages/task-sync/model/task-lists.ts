import { addDays } from './calendar-day.ts'
import type { TaskOccurrence } from './task-schema.ts'
import { dayLabel, isOverdue } from './task-row.ts'

// The lists of variant A and their rules, the same on every client: which occurrences a list
// shows for the current day, how they group and in which order (spec #138, «Списки»; Q3 (#136)).
// Pure: no database, no platform. `@steady/task-sync/task-list` exports it for every client.

export { addDays, localDay } from './calendar-day.ts'
export { followToday } from './today.ts'

/** A list of tasks by days. #149 adds «Все задачи», «Входящие» and «Выполненные». */
export type TaskList = 'today' | 'tomorrow' | 'next7'

/** The lists in the order of the sidebar. */
export const taskLists: readonly TaskList[] = ['today', 'tomorrow', 'next7']

/** Whether `value` names a list. */
export function isTaskList(value: unknown): value is TaskList {
  return taskLists.includes(value as TaskList)
}

/**
 * The group of a listed occurrence: overdue in Today, else the project of its task; null is the
 * group «Входящие» of tasks without a project, which every task is until projects (#157).
 */
export type TaskGroup = { kind: 'overdue' } | { kind: 'project'; project: string | null }

/** An occurrence of a list with its group; its day, time and moment are always known. */
export type TaskListItem = TaskOccurrence & {
  scheduledOn: string | null
  plannedTime: number | null
  completedAt: string | null
  group: TaskGroup
}

/** The number of open occurrences of each list, for the sidebar. */
export type TaskListCounts = Record<TaskList, number>

/**
 * The days a list shows for `today`: from `from` to `to`, and the open occurrences of the days
 * before `overdueBefore` if set.
 */
export function listDays(list: TaskList, today: string) {
  if (list === 'tomorrow') {
    const tomorrow = addDays(today, 1)
    return { from: tomorrow, to: tomorrow, overdueBefore: null }
  }
  if (list === 'next7') return { from: today, to: addDays(today, 6), overdueBefore: null }
  return { from: today, to: today, overdueBefore: today }
}

/** The days every list of `today` together shows, for the counts. */
export function allListDays(today: string) {
  return { from: today, to: addDays(today, 6), overdueBefore: today }
}

/** Whether `list` of `today` shows `occurrence`, by what this device shows of it. */
export function inList(list: TaskList, today: string, occurrence: TaskOccurrence) {
  const day = occurrence.scheduledOn ?? null
  if (day === null) return false
  const { from, to, overdueBefore } = listDays(list, today)
  return (
    (day >= from && day <= to) || (overdueBefore !== null && isOverdue(occurrence, overdueBefore))
  )
}

/** The group of an occurrence in `list`: only Today has «Просроченные». */
export function groupOf(list: TaskList, today: string, occurrence: TaskOccurrence): TaskGroup {
  if (list === 'today' && isOverdue(occurrence, today)) return { kind: 'overdue' }
  return { kind: 'project', project: null }
}

/**
 * The order of a list (Q3 (#136)): by planned day, «Без даты» last; then the timed ones by time,
 * then the untimed; then by the moment the task was created.
 */
export function compareListed(
  a: TaskOccurrence & { createdAt: string | null },
  b: TaskOccurrence & { createdAt: string | null },
) {
  const day = (item: TaskOccurrence) => item.scheduledOn ?? '9999-99-99'
  const time = (item: TaskOccurrence) => item.plannedTime ?? 24 * 60
  return (
    day(a).localeCompare(day(b)) ||
    time(a) - time(b) ||
    (a.createdAt ?? '').localeCompare(b.createdAt ?? '') ||
    a.id.localeCompare(b.id)
  )
}

/** The items of `list` of `today` out of the listed occurrences, grouped and in order. */
export function listItems(
  list: TaskList,
  today: string,
  listed: (TaskOccurrence & { createdAt: string | null })[],
): TaskListItem[] {
  return listed
    .filter((occurrence) => inList(list, today, occurrence))
    .sort(compareListed)
    .map(({ createdAt: _createdAt, ...occurrence }) => ({
      ...occurrence,
      scheduledOn: occurrence.scheduledOn ?? null,
      plannedTime: occurrence.plannedTime ?? null,
      completedAt: occurrence.completedAt ?? null,
      group: groupOf(list, today, occurrence),
    }))
}

/** The open occurrences of each list of `today` out of the listed ones. */
export function listCounts(today: string, listed: TaskOccurrence[]): TaskListCounts {
  const count = (list: TaskList) =>
    listed.filter((occurrence) => !occurrence.completed && inList(list, today, occurrence)).length
  return { today: count('today'), tomorrow: count('tomorrow'), next7: count('next7') }
}

/** A titled group of a list as the screen shows it, with the number of its open items. */
export type TaskListSection = {
  /** Stable key of the group: `overdue`, `inbox`, or `all` for an ungrouped list. */
  key: string
  /** The heading of the group; null for an ungrouped list. */
  title: string | null
  open: number
  items: TaskListItem[]
}

/**
 * The sections of a list as in the design: Today shows «Просроченные», then its day by project
 * («Входящие» for now); Tomorrow and the next 7 days are one flat list.
 */
export function listSections(list: TaskList, items: TaskListItem[]): TaskListSection[] {
  const open = (part: TaskListItem[]) => part.filter((item) => !item.completed).length
  if (list !== 'today')
    return items.length ? [{ key: 'all', title: null, open: open(items), items }] : []
  const overdue = items.filter((item) => item.group.kind === 'overdue')
  const inbox = items.filter((item) => item.group.kind === 'project' && item.group.project === null)
  return [
    { key: 'overdue', title: 'Просроченные', open: open(overdue), items: overdue },
    { key: 'inbox', title: 'Входящие', open: open(inbox), items: inbox },
  ].filter((section) => section.items.length > 0)
}

/** The heading of a list. */
export function listTitle(list: TaskList): string {
  return list === 'today' ? 'Сегодня' : list === 'tomorrow' ? 'Завтра' : 'Следующие 7 дней'
}

/** The title of an empty list. */
export function emptyListTitle(list: TaskList): string {
  return list === 'today'
    ? 'На сегодня задач нет'
    : list === 'tomorrow'
      ? 'На завтра задач нет'
      : 'Здесь пока пусто'
}

/**
 * The day a task added in `list` gets: Today and Tomorrow their day, the next 7 days none (#7).
 * A task added without a day is not shown in the list; the client then opens «Входящие» (#149).
 */
export function quickAddDay(list: TaskList, today: string): string | null {
  if (list === 'today') return today
  if (list === 'tomorrow') return addDays(today, 1)
  return null
}

/** Where the quick add of `list` puts a task: its project and day, «Входящие · Завтра». */
export function quickAddContext(list: TaskList, today: string): string {
  return 'Входящие · ' + dayLabel(quickAddDay(list, today), today)
}
