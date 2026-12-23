import { addDays } from './calendar-day.ts'
import { takesTasks, type ProjectListItem, type TaskProject } from './project.ts'
import { compareProjects } from './project-values.ts'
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

/** An open list: a shared one, or the list of a project by its id. */
export type ListContext = TaskList | { project: string }

export function isListContext(value: unknown): value is ListContext {
  if (typeof value !== 'object' || value === null) return isTaskList(value)
  return typeof (value as { project?: unknown }).project === 'string'
}

/** A stable key of an open list: two contexts of one list are different objects. */
export function listKey(list: ListContext): string {
  return typeof list === 'string' ? list : 'project:' + list.project
}

/**
 * The group of a listed occurrence: overdue in Today, else the project of its task by its id; null
 * is the group «Входящие» of tasks without a project.
 */
export type TaskGroup = { kind: 'overdue' } | { kind: 'project'; project: string | null }

/** An occurrence of a list with its group; its fields are always known. */
export type TaskListItem = TaskOccurrence & {
  priority: TaskPriority | null
  project: TaskProject | null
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

/** Whether the task of an occurrence is of an archived project, so it can only be read. */
export function isArchived({ project }: Pick<TaskOccurrence, 'project'>) {
  return project?.archived ?? false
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

export function listDays(list: ListContext, today: string): ListDays {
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

/** Every open occurrence and no other, as the numbers of the projects count them. */
export const openDays: ListDays = {
  from: '',
  to: '',
  openBefore: null,
  open: true,
  completed: false,
  deleted: false,
}

/** The occurrences every counted list of `today` together stores. */
export function countedDays(today: string): ListDays {
  return { ...listDays('next7', today), open: true }
}

/**
 * Whether `list` of `today` shows `occurrence`, by what this device shows of it. The open tasks of
 * an archived project show in its own list alone (Q6 (#136)).
 */
export function inList(list: ListContext, today: string, occurrence: TaskOccurrence) {
  if (isDeleted(occurrence)) return list === 'deleted'
  if (list === 'deleted') return false
  if (list === 'completed') return occurrence.completed
  const project = occurrence.project ?? null
  if (typeof list !== 'string') return !occurrence.completed && project?.id === list.project
  if (project?.archived) return false
  if (list === 'all') return !occurrence.completed
  if (list === 'inbox') return !occurrence.completed && project === null
  const day = occurrence.scheduledOn ?? null
  if (day === null) return false
  const { from, to, openBefore } = listDays(list, today)
  return (day >= from && day <= to) || (openBefore !== null && isOverdue(occurrence, openBefore))
}

/** The group of an occurrence in `list`: only Today has «Просроченные». */
export function groupOf(list: ListContext, today: string, occurrence: TaskOccurrence): TaskGroup {
  if (list === 'today' && isOverdue(occurrence, today)) return { kind: 'overdue' }
  return { kind: 'project', project: occurrence.project?.id ?? null }
}

type ListedOccurrence = TaskOccurrence & { createdAt: string | null }

/**
 * The order of every list but «Выполненные» and «Удалённые» (Q3 (#136)): by planned day, «Без даты»
 * last; then the timed ones by time, then the untimed; then by the moment the task was created.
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

function orderOf(list: ListContext) {
  if (list === 'completed') return compareCompleted
  return list === 'deleted' ? compareDeleted : compareListed
}

/** The items of `list` of `today` out of the listed occurrences, grouped and in order. */
export function listItems(
  list: ListContext,
  today: string,
  listed: ListedOccurrence[],
): TaskListItem[] {
  return listed
    .filter((occurrence) => inList(list, today, occurrence))
    .sort(orderOf(list))
    .map(({ createdAt: _createdAt, ...occurrence }) => ({
      ...occurrence,
      priority: occurrence.priority ?? null,
      project: occurrence.project ?? null,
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
  /** Stable key of the group: `overdue`, `inbox`, the id of a project, or `flat` without groups. */
  key: string
  /** The project of the group, for its dot; null for every other one. */
  project: TaskProject | null
  /** The heading of the group; null for an ungrouped list. */
  title: string | null
  open: number
  items: TaskListItem[]
}

/** Whether `list` shows its tasks under the headings of their projects. */
const groupsByProject = (list: ListContext) => list === 'today' || list === 'all'

/**
 * The sections of a list as in the design: Today shows «Просроченные», then its day by project;
 * «Все задачи» its tasks by project, «Входящие» last (M14 (#136)); the other lists, also the one of
 * a project, are flat.
 */
export function listSections(list: ListContext, items: TaskListItem[]): TaskListSection[] {
  const section = (
    key: string,
    title: string | null,
    items: TaskListItem[],
    project: TaskProject | null = null,
  ) => ({ key, title, project, open: items.filter((item) => !item.completed).length, items })
  if (!groupsByProject(list)) return items.length > 0 ? [section('flat', null, items)] : []
  const overdue = items.filter((item) => item.group.kind === 'overdue')
  const planned = items.filter((item) => item.group.kind !== 'overdue')
  const projects = new Map(
    planned.flatMap(({ project }) => (project ? [[project.id, project]] : [])),
  )
  return [
    section('overdue', 'Просроченные', overdue),
    ...[...projects.values()].sort(compareProjects).map((project) =>
      section(
        project.id,
        project.name,
        planned.filter((item) => item.project?.id === project.id),
        project,
      ),
    ),
    section(
      'inbox',
      listTitle('inbox'),
      planned.filter((item) => item.project === null),
    ),
  ].filter(({ items }) => items.length > 0)
}

/**
 * The project a row of `list` names: none in the list of the project itself or under its heading,
 * where it would only repeat them. See `projectLabel`.
 */
export function rowProject(
  list: ListContext,
  { project, group }: Pick<TaskListItem, 'project' | 'group'>,
): TaskProject | null {
  const headed = typeof list !== 'string' || (groupsByProject(list) && group.kind === 'project')
  return headed ? null : project
}

/** The heading of a shared list; the one of a project is its name. */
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
export function emptyListTitle(list: ListContext, storageEmpty = false): string {
  if (list === 'completed') return 'Нет выполненных задач'
  if (list === 'deleted') return 'Удалённых задач нет'
  if (storageEmpty) return 'Задач пока нет'
  if (list === 'today') return 'На сегодня задач нет'
  if (list === 'tomorrow') return 'На завтра задач нет'
  return 'Здесь пока пусто'
}

/**
 * Whether tasks can be added in `list`: in every one but «Выполненные», «Удалённые» and a project
 * that takes none, see `takesTasks`. `project` is the project of the list, null until it is known.
 */
export function hasQuickAdd(
  list: ListContext,
  project: Pick<ProjectListItem, 'archived' | 'delivery'> | null = null,
): boolean {
  if (typeof list !== 'string') return project !== null && takesTasks(project)
  return list !== 'completed' && list !== 'deleted'
}

/**
 * The day a task added in `list` gets: Today and Tomorrow their day, the other lists none
 * (#7). A task the list does not show after it was added opens its own list, see
 * `listAfterAdding`.
 */
export function quickAddDay(list: ListContext, today: string): string | null {
  if (list === 'today') return today
  if (list === 'tomorrow') return addDays(today, 1)
  return null
}

/** The project a task added in `list` gets, by its id: the one of the list, or none. */
export function quickAddProject(list: ListContext): string | null {
  return typeof list === 'string' ? null : list.project
}

/**
 * The list to show after a task was added in `list`: the same one if it shows the task, else the
 * list of its project, «Входящие» without one (prototype `saveTask`).
 */
export function listAfterAdding(
  list: ListContext,
  today: string,
  task: TaskOccurrence,
): ListContext {
  if (inList(list, today, task)) return list
  return task.project ? { project: task.project.id } : 'inbox'
}

/**
 * Where the quick add of `list` puts a task: its project and day, «Входящие · Завтра», «Студия ·
 * Без даты». `project` is the project of the list.
 */
export function quickAddContext(
  list: ListContext,
  today: string,
  project: Pick<TaskProject, 'name'> | null = null,
): string {
  const place = typeof list === 'string' ? listTitle('inbox') : (project?.name ?? 'Проект')
  return place + ' · ' + dayLabel(quickAddDay(list, today), today)
}
