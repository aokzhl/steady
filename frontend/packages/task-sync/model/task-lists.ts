import { addDays } from './calendar-day.ts'
import type { TaskPriority } from './task-priority.ts'
import type { TaskOccurrence } from './task-schema.ts'
import { dayLabel, isOverdue } from './task-row.ts'

// The lists of variant A and their rules, the same on every client: which occurrences a list
// shows for the current day, how they group and in which order (spec #138, «Списки»; Q3 (#136)).
// Pure: no database, no platform. `@steady/task-sync/task-list` exports it for every client.

export { addDays, localDay } from './calendar-day.ts'
export { firstLoadTitle } from './first-load.ts'
export { followToday } from './today.ts'

/**
 * A list of tasks: «Все задачи» with every open task, the lists by days, «Входящие» with the
 * open tasks without a project, «Выполненные» with every completed one and «Удалённые» with every
 * deleted one, which no other list shows.
 */
export type TaskList = 'all' | 'today' | 'tomorrow' | 'next7' | 'inbox' | 'completed' | 'deleted'

/** The lists in the order of the sidebar. */
export const taskLists: readonly TaskList[] = [
  'all',
  'today',
  'tomorrow',
  'next7',
  'inbox',
  'completed',
  'deleted',
]

/** Whether `value` names a list. */
export function isTaskList(value: unknown): value is TaskList {
  return taskLists.includes(value as TaskList)
}

/**
 * The group of a listed occurrence: overdue in Today, else the project of its task; null is the
 * group «Входящие» of tasks without a project, which every task is until projects (#157).
 */
export type TaskGroup = { kind: 'overdue' } | { kind: 'project'; project: string | null }

/** An occurrence of a list with its group; its fields are always known. */
export type TaskListItem = TaskOccurrence & {
  priority: TaskPriority | null
  scheduledOn: string | null
  plannedTime: number | null
  completedAt: string | null
  deletedAt: string | null
  group: TaskGroup
}

/**
 * The number of open occurrences of each list, for the sidebar; «Выполненные» and «Удалённые» have
 * none.
 */
export type TaskListCounts = Record<Exclude<TaskList, 'completed' | 'deleted'>, number>

/** Whether this device shows the task of an occurrence as deleted. */
export function isDeleted({ deletedAt }: Pick<TaskOccurrence, 'deletedAt'>) {
  return (deletedAt ?? null) !== null
}

/**
 * The occurrences a list stores for `today`, by their stored day and completion: the days from
 * `from` to `to`, and the open occurrences of the days before `openBefore` if set; `open` takes
 * every open occurrence and `completed` every completed one, with a day or without. None of them
 * is deleted; `deleted` takes every deleted one. The shown values decide with `inList`.
 */
export type ListDays = {
  from: string
  to: string
  openBefore: string | null
  open: boolean
  completed: boolean
  deleted: boolean
}

export function listDays(list: TaskList, today: string): ListDays {
  const day = {
    from: today,
    to: today,
    openBefore: null,
    open: false,
    completed: false,
    deleted: false,
  }
  if (list === 'today') return { ...day, openBefore: today }
  if (list === 'tomorrow') return { ...day, from: addDays(today, 1), to: addDays(today, 1) }
  if (list === 'next7') return { ...day, to: addDays(today, 6) }
  if (list === 'completed') return { ...day, completed: true }
  if (list === 'deleted') return { ...day, deleted: true }
  return { ...day, open: true }
}

/** The occurrences every counted list of `today` together stores. */
export function countedDays(today: string): ListDays {
  return { ...listDays('next7', today), open: true }
}

/** Whether `list` of `today` shows `occurrence`, by what this device shows of it. */
export function inList(list: TaskList, today: string, occurrence: TaskOccurrence) {
  if (isDeleted(occurrence)) return list === 'deleted'
  if (list === 'deleted') return false
  // Every task is without a project until projects (#157), so «Входящие» shows the same ones.
  if (list === 'all' || list === 'inbox') return !occurrence.completed
  if (list === 'completed') return occurrence.completed
  const day = occurrence.scheduledOn ?? null
  if (day === null) return false
  const { from, to, openBefore } = listDays(list, today)
  return (day >= from && day <= to) || (openBefore !== null && isOverdue(occurrence, openBefore))
}

/** The group of an occurrence in `list`: only Today has «Просроченные». */
export function groupOf(list: TaskList, today: string, occurrence: TaskOccurrence): TaskGroup {
  if (list === 'today' && isOverdue(occurrence, today)) return { kind: 'overdue' }
  return { kind: 'project', project: null }
}

type ListedOccurrence = TaskOccurrence & { createdAt: string | null }

/**
 * The order of every list but «Выполненные» and «Удалённые» (Q3 (#136)): by planned day, «Без даты» last; then
 * the timed ones by time, then the untimed; then by the moment the task was created.
 */
export function compareListed(a: ListedOccurrence, b: ListedOccurrence) {
  const day = (item: TaskOccurrence) => item.scheduledOn ?? '9999-99-99'
  const time = (item: TaskOccurrence) => item.plannedTime ?? 24 * 60
  return (
    day(a).localeCompare(day(b)) ||
    time(a) - time(b) ||
    (a.createdAt ?? '').localeCompare(b.createdAt ?? '') ||
    a.id.localeCompare(b.id)
  )
}

/**
 * The order of «Выполненные» (Q3 (#136)): the last marked first; the ones marked before moments
 * were kept go last.
 */
export function compareCompleted(a: ListedOccurrence, b: ListedOccurrence) {
  return (b.completedAt ?? '').localeCompare(a.completedAt ?? '') || compareListed(a, b)
}

/** The order of «Удалённые» (Q3 (#136)): the last deleted first. */
export function compareDeleted(a: ListedOccurrence, b: ListedOccurrence) {
  return (b.deletedAt ?? '').localeCompare(a.deletedAt ?? '') || compareListed(a, b)
}

function orderOf(list: TaskList) {
  if (list === 'completed') return compareCompleted
  return list === 'deleted' ? compareDeleted : compareListed
}

/** The items of `list` of `today` out of the listed occurrences, grouped and in order. */
export function listItems(
  list: TaskList,
  today: string,
  listed: ListedOccurrence[],
): TaskListItem[] {
  return listed
    .filter((occurrence) => inList(list, today, occurrence))
    .sort(orderOf(list))
    .map(({ createdAt: _createdAt, ...occurrence }) => ({
      ...occurrence,
      priority: occurrence.priority ?? null,
      scheduledOn: occurrence.scheduledOn ?? null,
      plannedTime: occurrence.plannedTime ?? null,
      completedAt: occurrence.completedAt ?? null,
      deletedAt: occurrence.deletedAt ?? null,
      group: groupOf(list, today, occurrence),
    }))
}

/** The open occurrences of each list of `today` out of the listed ones. */
export function listCounts(today: string, listed: TaskOccurrence[]): TaskListCounts {
  const count = (list: TaskList) =>
    listed.filter((occurrence) => !occurrence.completed && inList(list, today, occurrence)).length
  return {
    all: count('all'),
    today: count('today'),
    tomorrow: count('tomorrow'),
    next7: count('next7'),
    inbox: count('inbox'),
  }
}

/** A titled group of a list as the screen shows it, with the number of its open items. */
export type TaskListSection = {
  /** Stable key of the group: `overdue`, `inbox`, or `flat` for an ungrouped list. */
  key: string
  /** The heading of the group; null for an ungrouped list. */
  title: string | null
  open: number
  items: TaskListItem[]
}

/**
 * The sections of a list as in the design: Today shows «Просроченные», then its day by project;
 * «Все задачи» its tasks by project («Входящие» for now); the other lists are one flat list.
 */
export function listSections(list: TaskList, items: TaskListItem[]): TaskListSection[] {
  const open = (part: TaskListItem[]) => part.filter((item) => !item.completed).length
  if (list !== 'today' && list !== 'all')
    return items.length ? [{ key: 'flat', title: null, open: open(items), items }] : []
  const overdue = items.filter((item) => item.group.kind === 'overdue')
  const inbox = items.filter((item) => item.group.kind === 'project' && item.group.project === null)
  return [
    { key: 'overdue', title: 'Просроченные', open: open(overdue), items: overdue },
    { key: 'inbox', title: listTitle('inbox'), open: open(inbox), items: inbox },
  ].filter((section) => section.items.length > 0)
}

/** The heading of a list. */
export function listTitle(list: TaskList): string {
  return {
    all: 'Все задачи',
    today: 'Сегодня',
    tomorrow: 'Завтра',
    next7: 'Следующие 7 дней',
    inbox: 'Входящие',
    completed: 'Выполненные',
    deleted: 'Удалённые',
  }[list]
}

/**
 * The title of an empty list. With `storageEmpty` the space has no task but deleted ones
 * (`watchEmpty`),
 * which reads differently in every list tasks can be added in; each client hints there how to add
 * the first one.
 */
export function emptyListTitle(list: TaskList, storageEmpty = false): string {
  if (list === 'completed') return 'Нет выполненных задач'
  if (list === 'deleted') return 'Удалённых задач нет'
  if (storageEmpty) return 'Задач пока нет'
  if (list === 'today') return 'На сегодня задач нет'
  if (list === 'tomorrow') return 'На завтра задач нет'
  return 'Здесь пока пусто'
}

/** Whether tasks can be added in `list`: in every list but «Выполненные» and «Удалённые». */
export function hasQuickAdd(list: TaskList): boolean {
  return list !== 'completed' && list !== 'deleted'
}

/**
 * The day a task added in `list` gets: Today and Tomorrow their day, the other lists none
 * (#7). A task the list does not show after it was added opens «Входящие» selected (prototype
 * `saveTask`): see `listAfterAdding`.
 */
export function quickAddDay(list: TaskList, today: string): string | null {
  if (list === 'today') return today
  if (list === 'tomorrow') return addDays(today, 1)
  return null
}

/** The list to show after a task was added in `list`: «Входящие» if `list` does not show it. */
export function listAfterAdding(list: TaskList, today: string, task: TaskOccurrence): TaskList {
  return inList(list, today, task) ? list : 'inbox'
}

/** Where the quick add of `list` puts a task: its project and day, «Входящие · Завтра». */
export function quickAddContext(list: TaskList, today: string): string {
  return 'Входящие · ' + dayLabel(quickAddDay(list, today), today)
}
