import { addDays } from './calendar-day.ts'
import { counted } from './counted.ts'
import { takesTasks, type ProjectListItem, type TaskProject } from './project.ts'
import { compareCreated } from './project-values.ts'
import { hasLabel, labelTag, type TaskLabel } from './label.ts'
import {
  chosenLabels,
  listLabel,
  listProject,
  noFilter,
  openedFilter,
  periodLabel,
  workingFilter,
  type LabelMatch,
  type ListFilter,
  type Period,
} from './list-filter.ts'
import type { TaskPriority } from './task-priority.ts'
import {
  currentOccurrence,
  deletedSubtasks,
  isOfWeek,
  nearestOpen,
  occurrencesBetween,
  passedWeek,
  shownWithin,
  undatedWeek,
  withSubtasks,
  type Series,
  type SeriesPlace,
} from './series.ts'
import { mondayOf } from './recurrence.ts'
import { hasOpen, isOpen, progressOf, type SubtaskProgress } from './subtask.ts'
import type { TaskOccurrence, TaskParent } from './task-schema.ts'
import { dayLabel, isOverdue } from './task-row.ts'

// The lists of variant A and their rules, the same on every client: which occurrences a list
// shows for the current day, how they group and in which order (spec #138, «Списки»; Q3 (#136)).
// Pure: no database, no platform. `@steady/task-sync/task-list` exports it for every client.

export { addDays, localDay } from './calendar-day.ts'
export { firstLoadTitle } from './first-load.ts'
export { followToday } from './today.ts'
export { listLabel, listProject } from './list-filter.ts'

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
 * An open list: a shared one, or the list of a project or of a label by its id. What narrows it is
 * apart, in a `ListFilter`.
 */
export type ListContext = TaskList | { project: string } | { label: string }

export function isListContext(value: unknown): value is ListContext {
  if (typeof value !== 'object' || value === null) return isTaskList(value)
  const { project, label } = value as { project?: unknown; label?: unknown }
  return typeof (project ?? label) === 'string'
}

/** A stable key of an open list: two contexts of one list are different objects. */
export function listKey(list: ListContext): string {
  if (typeof list === 'string') return list
  return 'project' in list ? 'project:' + list.project : 'label:' + list.label
}

/**
 * The group of a listed occurrence: overdue in Today, else the project of its task by its id; null
 * is the group «Входящие» of tasks without a project.
 */
export type TaskGroup = { kind: 'overdue' } | { kind: 'project'; project: string | null }

/** An occurrence of a list with its group; its fields are always known. */
export type TaskListItem = Omit<TaskOccurrence, 'children'> & {
  skipped: boolean
  priority: TaskPriority | null
  project: TaskProject | null
  labels: readonly TaskLabel[]
  scheduledOn: string | null
  plannedTime: number | null
  completedAt: string | null
  deletedAt: string | null
  /** What an occurrence of a repeating task is of; null for a one-off task. */
  series: SeriesPlace | null
  /** What the last occurrence of a series that ended was of; null for any other. */
  ended: SeriesPlace | null
  /** What a subtask belongs to; a list has one apart from its parent only in «Удалённые». */
  parent: TaskParent | null
  /** The subtasks to show under the task: all of them, or the ones the filter keeps. */
  children: readonly TaskListItem[]
  /** How many of all its subtasks are done; null without subtasks. */
  progress: SubtaskProgress | null
  group: TaskGroup
  /**
   * The filter keeps not this task but a subtask of it: it only tells where that one belongs, and
   * is no result, see `foundCount`.
   */
  contextOnly: boolean
  /**
   * The task is done and the list would not show it but for an open subtask (Q5 (#136) (а)): it is
   * no result either.
   */
  keptForChildren: boolean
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
 * The shared list whose days or completions a period takes; `undated` and `all` have none of their
 * own, they are every open task with and without a day.
 */
function periodList(period: Period): TaskList {
  return period === 'undated' ? 'all' : period
}

/** Whether a task with `labels` has the `chosen` ones as `match` asks; without any, every task. */
export function matchesLabels(
  labels: readonly Pick<TaskLabel, 'id'>[],
  chosen: readonly string[],
  match: LabelMatch,
): boolean {
  if (chosen.length === 0) return true
  return match === 'all'
    ? chosen.every((label) => hasLabel(labels, label))
    : chosen.some((label) => hasLabel(labels, label))
}

/**
 * The one-off occurrences a list stores for `today`, by their stored day and completion: the days from
 * `from` to `to`, and the open occurrences of the days before `openBefore` if set; `open` takes
 * every open occurrence and `completed` the ones completed since that moment, '' for all of them and null
 * for none, with a day or without; `undated` the open
 * ones without a day. None of them
 * is deleted; `deleted` takes every deleted one. The shown values decide with `inList`. See
 * `seriesDays` for the series.
 */
export type ListDays = {
  from: string
  to: string
  openBefore: string | null
  open: boolean
  undated: boolean
  completed: string | null
  deleted: boolean
  /** The Monday of a week whose rows are read besides the ones of the days; null for none. */
  week: string | null
}

export function listDays(
  list: ListContext,
  today: string,
  { period }: Pick<ListFilter, 'period'> = noFilter,
): ListDays {
  // A project and a label store what their period does, and their open tasks: an archived project
  // shows these whatever the period.
  if (typeof list !== 'string') return { ...listDays(periodList(period), today), open: true }
  const day = {
    from: today,
    to: today,
    openBefore: null,
    open: false,
    undated: false,
    completed: null,
    deleted: false,
    week: null,
  }
  if (list === 'today') return { ...day, openBefore: today }
  if (list === 'tomorrow') return { ...day, from: addDays(today, 1), to: addDays(today, 1) }
  if (list === 'next7') return { ...day, to: addDays(today, 6) }
  if (list === 'completed') return { ...day, completed: '' }
  if (list === 'deleted') return { ...day, deleted: true }
  return { ...day, open: true }
}

/**
 * The days of a series the list of `days` needs the rows of: its own, or all from today on where one
 * open occurrence stands for the series, with the week of the first one, which may have no day yet. So
 * the rows of the years before are not read.
 */
export function seriesDays({ from, to, open, deleted }: ListDays) {
  return { from: mondayOf(from), through: open || deleted ? '9999-12-31' : to }
}

/** The occurrences every counted list of `today` together stores. */
export function countedDays(today: string): ListDays {
  return { ...listDays('next7', today), open: true }
}

/**
 * Whether `list` of `today` shows `occurrence` under `filter`, by what this device shows of it. The
 * open tasks of an archived project show in its own list alone (Q6 (#136)).
 */
export function inList(
  list: ListContext,
  today: string,
  occurrence: TaskOccurrence,
  filter: ListFilter = noFilter,
) {
  return (
    inPlace(list, today, occurrence, filter) &&
    matchesLabels(occurrence.labels ?? [], chosenLabels(list, filter), filter.match)
  )
}

/** `inList` without the labels: the ones chosen, and the one whose list it is. */
function inPlace(
  list: ListContext,
  today: string,
  occurrence: TaskOccurrence,
  { period }: Pick<ListFilter, 'period'>,
): boolean {
  if (isDeleted(occurrence)) return list === 'deleted'
  const project = occurrence.project ?? null
  if (typeof list !== 'string') {
    const own = listProject(list)
    if (own !== null && project?.id !== own) return false
    // An archived project shows its open tasks, which no shared list does.
    if (period === 'all' && own !== null) return hasOpen(occurrence)
    // A week whose day is not chosen has its days all the same.
    const dated = (occurrence.scheduledOn ?? null) !== null || occurrence.series != null
    if (period === 'undated' && dated) return false
    return inPlace(periodList(period), today, occurrence, noFilter)
  }
  if (list === 'deleted') return false
  // The days of a series are done one by one, and the next one has its subtasks open again: what was
  // left of one is no debt and keeps it nowhere (#163).
  if (list === 'completed') return occurrence.series ? occurrence.completed : !hasOpen(occurrence)
  if (project?.archived) return false
  if (list === 'all') return hasOpen(occurrence)
  if (list === 'inbox') return hasOpen(occurrence) && project === null
  const day = occurrence.scheduledOn ?? null
  // A week is in Today on each day of it without a chosen one, and after it: see `undatedWeek` and
  // `passedWeek`.
  const thisWeek = isOfWeek(occurrence) && occurrence.series?.on === mondayOf(today)
  if (list === 'today' && thisWeek && (day === null || day < today)) return true
  if (day === null) return false
  const { from, to, openBefore } = listDays(list, today)
  return (day >= from && day <= to) || (openBefore !== null && isLate(occurrence, openBefore))
}

/** Whether a day before `today` still has something to do: the task itself or a subtask of it. */
export const isLate = (occurrence: TaskOccurrence, today: string) =>
  isOverdue({ ...occurrence, completed: !hasOpen(occurrence) }, today)

/** The group of an occurrence in `list`: only Today has «Просроченные». */
export function groupOf(list: ListContext, today: string, occurrence: TaskOccurrence): TaskGroup {
  if (list === 'today' && isLate(occurrence, today)) return { kind: 'overdue' }
  return { kind: 'project', project: occurrence.project?.id ?? null }
}

/** An occurrence a space listed, with the moment its task was created for the order. */
export type ListedOccurrence = TaskOccurrence & { createdAt: string | null }

/**
 * The occurrences of a series that `list` of `today` may show: the ones of its days, else one for the
 * whole series (spec #141, «Списки»). `inList` decides the rest.
 */
const occurrencesIn = (series: Series<ListedOccurrence>, list: TaskList, today: string) =>
  list === 'deleted'
    ? deletedIn(series, today)
    : daysIn(series, list, today).map((occurrence) => withSubtasks(series, occurrence))

/** A deleted series as one row, and the subtasks deleted by themselves, which are in no occurrence. */
function deletedIn(series: Series<ListedOccurrence>, today: string): ListedOccurrence[] {
  // The ones of a series that ended are with its last occurrence, which is a one-off task.
  if (series.ended) return []
  const current = currentOccurrence(series, today)
  const own = isDeleted(series.task) ? [withSubtasks(series, current)] : []
  return [...own, ...deletedSubtasks(series, current)]
}

function daysIn(
  series: Series<ListedOccurrence>,
  list: TaskList,
  today: string,
): ListedOccurrence[] {
  if (isDeleted(series.task)) return []
  if (list === 'completed') return series.kept.filter(({ completed }) => completed)
  const { from, to } = listDays(list, today)
  if (list === 'today')
    return [
      ...occurrencesBetween(series, from, to),
      undatedWeek(series, today) ?? passedWeek(series, today) ?? [],
    ].flat()
  if (list === 'tomorrow') return occurrencesBetween(series, from, to)
  if (list === 'next7') return shownWithin(series, from, to)
  const nearest = nearestOpen(series, today)
  return nearest ? [nearest] : []
}

/**
 * The order of every list but «Выполненные» and «Удалённые» (Q3 (#136)): by planned day, a week whose
 * day is not chosen by its Sunday, «Без даты» last; then the timed ones by time, then the untimed; then by the moment the task was created.
 */
export function compareListed(a: ListedOccurrence, b: ListedOccurrence) {
  const day = ({ scheduledOn, series }: TaskOccurrence) =>
    scheduledOn ?? (series ? addDays(series.on, 6) : '9999-99-99')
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

/** The shared list whose order and moments `list` has: its own, or the one of its period. */
const shownList = (list: ListContext, period: Period) =>
  typeof list === 'string' ? list : periodList(period)

function orderOf(context: ListContext, { period }: ListFilter) {
  const list = shownList(context, period)
  if (list === 'completed') return compareCompleted
  return list === 'deleted' ? compareDeleted : compareListed
}

/** A listed task, or one just created, with all of its fields as `list` of `today` shows it. */
export function asListItem(
  list: ListContext,
  today: string,
  occurrence: TaskOccurrence,
): TaskListItem {
  const { children = [] } = occurrence
  return {
    ...occurrence,
    contextOnly: false,
    keptForChildren: false,
    parent: occurrence.parent ?? null,
    children: children.map((child) => asListItem(list, today, child)),
    progress: progressOf(children),
    priority: occurrence.priority ?? null,
    project: occurrence.project ?? null,
    labels: occurrence.labels ?? [],
    scheduledOn: occurrence.scheduledOn ?? null,
    plannedTime: occurrence.plannedTime ?? null,
    series: occurrence.series ?? null,
    ended: occurrence.ended ?? null,
    skipped: occurrence.skipped ?? false,
    completedAt: occurrence.completedAt ?? null,
    deletedAt: occurrence.deletedAt ?? null,
    group: groupOf(list, today, occurrence),
  }
}

/**
 * The items of `list` of `today` under `filter` out of the listed occurrences of one-off tasks and out
 * of the series, grouped and in order.
 * A task the chosen labels leave out comes as context if they keep a subtask of it.
 */
export function listItems(
  list: ListContext,
  today: string,
  listed: readonly ListedOccurrence[],
  filter: ListFilter = noFilter,
  series: readonly Series<ListedOccurrence>[] = [],
): TaskListItem[] {
  const chosen = chosenLabels(list, filter)
  const matches = ({ labels = [] }: TaskOccurrence) => matchesLabels(labels, chosen, filter.match)
  const place = shownList(list, filter.period)
  return (
    [...listed, ...series.flatMap((each) => occurrencesIn(each, place, today))]
      .flatMap((occurrence) => {
        const { children = [] } = occurrence
        if (matches(occurrence)) return [{ ...occurrence, contextOnly: false, of: children }]
        // Only the subtasks the filter keeps decide where their parent is.
        const kept = children.filter(matches)
        return kept.length > 0
          ? [{ ...occurrence, children: kept, contextOnly: true, of: children }]
          : []
      })
      .filter((occurrence) => inPlace(list, today, occurrence, filter))
      // A done day of a series is done for a subtask the filter keeps only if that one is.
      .filter(
        ({ contextOnly, series: repeats, children = [] }) =>
          !(contextOnly && repeats && place === 'completed') ||
          children.some(({ completed }) => completed),
      )
      .sort(orderOf(list, filter))
      .map(({ createdAt: _createdAt, contextOnly, of, ...occurrence }) => ({
        ...asListItem(list, today, occurrence),
        contextOnly,
        // All of them, whatever the filter leaves out.
        progress: progressOf(of),
        keptForChildren:
          occurrence.completed && !inPlace(list, today, { ...occurrence, children: [] }, filter),
      }))
  )
}

/**
 * How many of the items the list found: a task that is there only for its subtasks is not one of
 * them, and neither are these.
 */
export function foundCount(
  items: readonly Pick<TaskListItem, 'contextOnly' | 'keptForChildren'>[],
): number {
  return items.filter(({ contextOnly, keptForChildren }) => !contextOnly && !keptForChildren).length
}

/** «1 задача», «3 задачи», «15 задач». */
export const taskCountLabel = counted('задача', 'задачи', 'задач')
/** The same for a list that goes on with what is not read yet: «100+ задач». */
export const foundLabel = (found: number, hasMore: boolean): string =>
  hasMore ? `${found}+ задач` : taskCountLabel(found)

/** The open occurrences of each list of `today` out of the listed ones and the series. */
export function listCounts(
  today: string,
  listed: readonly TaskOccurrence[],
  series: readonly Series<ListedOccurrence>[] = [],
): TaskListCounts {
  const count = (list: TaskList) =>
    [...listed, ...series.flatMap((each) => occurrencesIn(each, list, today))].filter(
      (occurrence) => isOpen(occurrence) && inList(list, today, occurrence),
    ).length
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
 * «Все задачи» its tasks by project, «Входящие» last (M14 (#136)); the other lists, also the ones of
 * a project and of a label, are flat.
 */
export function listSections(list: ListContext, items: TaskListItem[]): TaskListSection[] {
  const section = (
    key: string,
    title: string | null,
    items: TaskListItem[],
    project: TaskProject | null = null,
  ) => ({
    key,
    title,
    project,
    open: items.filter((item) => isOpen(item) && !item.contextOnly).length,
    items,
  })
  if (!groupsByProject(list)) return items.length > 0 ? [section('flat', null, items)] : []
  const overdue = items.filter((item) => item.group.kind === 'overdue')
  const planned = items.filter((item) => item.group.kind !== 'overdue')
  const projects = new Map(
    planned.flatMap(({ project }) => (project ? [[project.id, project]] : [])),
  )
  return [
    section('overdue', 'Просроченные', overdue),
    ...[...projects.values()].sort(compareCreated).map((project) =>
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
  const headed = listProject(list) !== null || (groupsByProject(list) && group.kind === 'project')
  return headed ? null : project
}

/**
 * The moment a row shows instead of its planned day: the one of its mark where the marks order the
 * list, as «Выполненные» and the period of that name do; null elsewhere. For `taskRowMeta`.
 */
export function rowCompletedAt(
  list: ListContext,
  { period }: Pick<ListFilter, 'period'>,
  { completedAt }: Pick<TaskListItem, 'completedAt'>,
): string | null {
  return shownList(list, period) === 'completed' ? completedAt : null
}

/** The heading of a shared list; for any open list with its filter see `listHeading`. */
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
 * What an open list is of, as this device knows it: the project or the label may not be read yet. The
 * functions that take it with a filter apply the part of the filter that works, see `workingFilter`.
 */
export type ListSubject = {
  /** The project whose list is open; none for another list. */
  project?: Pick<TaskProject, 'name' | 'archived'> | null
  /** Every label of the space; a chosen one that is not among them was deleted. */
  labels: readonly TaskLabel[]
}

const working = (filter: ListFilter, list: ListContext, { labels, project = null }: ListSubject) =>
  workingFilter(filter, list, labels, project)

/** The chosen labels in words: «#дизайн и #важное» when a task needs all of them, else «или». */
function labelsInWords(ids: readonly string[], { labels }: ListSubject, { match }: ListFilter) {
  return ids
    .flatMap((id) => labels.filter((label) => label.id === id).map(labelTag))
    .join(match === 'all' ? ' и ' : ' или ')
}

/**
 * The heading of an open list with what narrows it: «Студия» with «Завтра» and «#дизайн и #важное»,
 * or «#дизайн» alone. A client joins the parts by « · ».
 */
export function listHeading(
  list: ListContext,
  kept: ListFilter,
  subject: ListSubject,
): { title: string; narrowed: string[] } {
  const filter = working(kept, list, subject)
  const labels = labelsInWords(chosenLabels(list, filter), subject, filter)
  const period = filter.period === 'all' ? '' : periodLabel(filter.period)
  if (listLabel(list) !== null)
    return { title: labels || 'Метка', narrowed: [period].filter(Boolean) }
  const title = typeof list === 'string' ? listTitle(list) : (subject.project?.name ?? 'Проект')
  return { title, narrowed: [period, labels].filter(Boolean) }
}

/** What an empty list says, and whether it offers «Сбросить фильтры». */
export type EmptyListText = { title: string; hint: string | null; reset: boolean }

/**
 * The text of an empty list under `filter`. An empty storage, labels no task has and an empty period
 * read differently; see `emptyListTitle` for the first and for a list nothing narrows.
 */
export function emptyListText(
  list: ListContext,
  kept: ListFilter,
  subject: ListSubject,
  storageEmpty = false,
): EmptyListText {
  const filter = working(kept, list, subject)
  if (!storageEmpty && filter.labels.length > 0)
    return {
      title: 'Нет задач по выбранным фильтрам',
      hint: typeof list === 'string' ? 'Измените метки' : 'Измените метки или период',
      reset: true,
    }
  if (!storageEmpty && filter.period !== 'all')
    return {
      title: periodLabel(filter.period) + ': задач нет',
      hint: 'Выберите другой период',
      reset: false,
    }
  return { title: emptyListTitle(list, storageEmpty), hint: null, reset: false }
}

/**
 * The title of an empty list. With `storageEmpty` the space has no task but deleted ones
 * (`SpaceSnapshot.empty`), which reads differently in every list tasks can be added in; each client hints there how to add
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
  if (listProject(list) !== null) return project !== null && takesTasks(project)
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
  return listProject(list)
}

/** The labels a task added in `list` gets, by their ids: the one of the list, or none. */
export function quickAddLabels(list: ListContext): string[] {
  const label = listLabel(list)
  return label === null ? [] : [label]
}

const noSubject: ListSubject = { labels: [] }

/**
 * The list to show after a task was added in `list` under `filter`: the same one if it shows the task,
 * with the filter or without it, else the list of its project, «Входящие» without one (prototype
 * `saveTask`). `filterAfterAdding` with the same arguments tells what narrows it then.
 */
export function listAfterAdding(
  list: ListContext,
  today: string,
  task: TaskOccurrence,
  filter: ListFilter = noFilter,
  subject: ListSubject = noSubject,
): ListContext {
  const shown = inList(list, today, task, working(filter, list, subject))
  if (shown || inList(list, today, task)) return list
  return task.project ? { project: task.project.id } : 'inbox'
}

/**
 * The filter to show `listAfterAdding` with: `filter` without the period or the labels that hide the
 * new task.
 */
export function filterAfterAdding(
  list: ListContext,
  today: string,
  task: TaskOccurrence,
  filter: ListFilter,
  subject: ListSubject,
): ListFilter {
  const next = listAfterAdding(list, today, task, filter, subject)
  const kept = next === list ? filter : openedFilter(next, filter)
  const shown = (narrowed: ListFilter) =>
    inList(next, today, task, working(narrowed, next, subject))
  if (shown(kept)) return kept
  return (
    [
      { ...kept, period: noFilter.period },
      { ...kept, labels: [], match: noFilter.match },
    ].find(shown) ?? noFilter
  )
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
  const place = listProject(list) === null ? listTitle('inbox') : (project?.name ?? 'Проект')
  return place + ' · ' + dayLabel(quickAddDay(list, today), today)
}
