import type { Transaction } from '@powersync/common'

import {
  askedTasks,
  daysProblem,
  type AskedDays,
  type FoundTasks,
  type TaskQuery,
  type TaskReference,
} from '../model/asked-tasks.ts'
import type { PeriodTasks } from '../model/calendar.ts'
import { noFilter, type ListFilter } from '../model/list-filter.ts'
import { takesTasks, type ProjectListItem, type TaskProject } from '../model/project.ts'
import type { TaskLabel } from '../model/label.ts'
import {
  currentOccurrence,
  deletedSubtasks,
  occurrenceAt,
  withSubtasks,
  type Series,
} from '../model/series.ts'
import {
  asListItem,
  isLate,
  listItems,
  type ListContext,
  type ListedOccurrence,
  type TaskListItem,
} from '../model/task-lists.ts'
import { everyTask, type SearchedText } from '../model/task-search.ts'
import {
  daysInAnyZone,
  inboxProject,
  type ReportRequest,
  type TimeReport,
} from '../model/time-report.ts'

/** The projects a task can go to and the labels it can get. */
export type AssignableCatalog = {
  projects: (TaskProject & Pick<ProjectListItem, 'delivery'>)[]
  labels: TaskLabel[]
}

/** An occurrence the model has named, as it is now. */
export type ReferredTask = {
  item: TaskListItem
  /** The note of the task; null without one. */
  note: string | null
  /** The notes of its subtasks, in their order. */
  childNotes: readonly (string | null)[]
}

/** What the Assistant reads of the tasks, by the same rules as the screens; nothing of it changes them. */
export type AssistantReads = {
  /** What a new task can get now, which each request tells the model. */
  readAssignable(): Promise<AssignableCatalog>
  /** Every project, the archived ones too, and every label. */
  readCatalog(): Promise<AssignableCatalog>
  /** The tasks of a query, or what is wrong in it, for the model. An unknown project or label finds nothing. */
  findTasks(query: TaskQuery): Promise<FoundTasks | { problem: string }>
  /** The occurrences by their names, in the same order; null for one that is not there any more. */
  readTasks(references: readonly TaskReference[]): Promise<(ReferredTask | null)[]>
  /** «Отчёт» of a period, as `watchReport`. */
  readReport(request: ReportRequest): Promise<TimeReport>
  /** Calls `listener` with `readTasks` of the same names, now and after each change of the tasks. */
  watchTasks(
    references: readonly TaskReference[],
    listener: (tasks: (ReferredTask | null)[]) => void,
    onError?: (error: Error) => void,
  ): () => void
}

type Reading = Pick<Transaction, 'getAll' | 'getOptional'>

/** One-off tasks and series as a space lists them. */
export type ListedTasks = {
  tasks: ListedOccurrence[]
  series: Series<ListedOccurrence>[]
}

/** Which tasks to read: of a list, of days of the calendar, or all but the past days of the series. */
export type TaskRange =
  | { kind: 'list'; list: ListContext; filter: ListFilter; /** Done since. */ since: string }
  | { kind: 'days'; days: AskedDays }
  | { kind: 'all' }

type ReadsPorts = {
  /** Refuses the commands of a closed space, and waits until it is open. */
  opened(): Promise<void>
  read<T>(read: (tx: Reading) => Promise<T>): Promise<T>
  today: () => string
  readChoices(tx: Reading): Promise<AssignableCatalog>
  /** The tasks of a range with their searched texts, which are read only `withNotes`. */
  readRange(
    tx: Reading,
    range: TaskRange,
    today: string,
    withNotes: boolean,
  ): Promise<ListedTasks & { textOf: (task: string) => SearchedText }>
  /** The groups of the calendar for `days` out of what was read for them. */
  periodOf(listed: ListedTasks, days: AskedDays, today: string): PeriodTasks
  /**
   * The tasks with these ids whole, the subtasks among them with their parents: `rootOf` gives the task a subtask
   * belongs to, or the task itself, and null for one that is not there.
   */
  readWhole(
    tx: Reading,
    tasks: readonly string[],
  ): Promise<
    ListedTasks & {
      rootOf: (task: string) => string | null
      noteOf: (task: string) => string | null
    }
  >
  readReport(tx: Reading, request: ReportRequest): Promise<TimeReport>
  /** Watches what `read` reads after each change of the tasks. */
  watch<T>(
    read: (tx: Reading) => Promise<T>,
    listener: (value: T) => void,
    onError?: (error: Error) => void,
  ): () => void
}

/** What the functions of the model read. */
export function openAssistantReads({
  opened,
  read,
  today: todayOf,
  readChoices,
  readRange,
  periodOf,
  readWhole,
  readReport,
  watch,
}: ReadsPorts): AssistantReads & { referred: typeof referred } {
  async function itemsOf(tx: Reading, query: TaskQuery, today: string) {
    const { list, project, words } = query
    const { projects } = await readChoices(tx)
    const isArchived = projects.some(({ id, archived }) => archived && id === project)
    if (!isArchived || ['completed', 'deleted', 'everywhere'].includes(list))
      return listedFor(tx, query, today)
    // Only its own list shows the open tasks of an archived project, whatever the period.
    const open = await listedFor(tx, { ...query, list: 'all', days: null }, today)
    const items = open.items.filter(
      (item) =>
        (list !== 'overdue' || isLate(item, today)) &&
        (list !== 'undated' || (item.scheduledOn === null && !item.series)),
    )
    if (list !== 'calendar') return { ...open, items }
    const done = await listedFor(tx, query, today)
    const textOf = (task: string) => {
      const text = open.textOf(task)
      return text.title === '' && words.length > 0 ? done.textOf(task) : text
    }
    return { items: [...done.items, ...items], textOf, isFiltered: false }
  }
  async function listedFor(tx: Reading, query: TaskQuery, today: string) {
    const { list, days, project, labels, match, words } = query
    const withNotes = words.length > 0
    if (list === 'everywhere') {
      const all = await readRange(tx, { kind: 'all' }, today, withNotes)
      return { ...all, items: everyTask(today, all.tasks, all.series), isFiltered: false }
    }
    if (list === 'calendar') {
      const planned = await readRange(tx, { kind: 'days', days: days! }, today, withNotes)
      const { week, ...groups } = periodOf(planned, days!, today)
      return { ...planned, items: [...groups.planned, ...week], isFiltered: false }
    }
    // «Просроченные» are a group of «Сегодня», and the tasks without a date are of «Все задачи».
    const shared = list === 'overdue' ? 'today' : list === 'undated' ? 'all' : list
    // Only its own list shows the open tasks of an archived project.
    const isOfProject = shared === 'all' && project !== null && project !== inboxProject
    const context: ListContext = isOfProject ? { project } : shared
    const filter: ListFilter = { ...noFilter, labels, match }
    const since = days ? daysInAnyZone(days.from, days.through).from : ''
    const range = { kind: 'list', list: context, filter, since } as const
    const listed = await readRange(tx, range, today, withNotes)
    const items = listItems(context, today, listed.tasks, filter, listed.series).filter(
      ({ group, scheduledOn, series }) =>
        (list !== 'overdue' || group.kind === 'overdue') &&
        (list !== 'undated' || (scheduledOn === null && !series)),
    )
    return { ...listed, items, isFiltered: true }
  }

  async function referred(tx: Reading, references: readonly TaskReference[]) {
    const today = todayOf()
    const { tasks, series, rootOf, noteOf } = await readWhole(
      tx,
      references.map(({ task }) => task),
    )
    return references.map(({ task, source }): ReferredTask | null => {
      const root = rootOf(task)
      const own = tasks.filter(({ taskId }) => taskId === root)
      const whole = series.find((each) => each.task.taskId === root)
      const isSource = ({ ended = null }: ListedOccurrence) =>
        source === null || (ended?.period === source.period && ended.on === source.on)
      const place =
        own.find(isSource) ??
        (whole &&
          (source
            ? occurrenceAt(whole, source)
            : withSubtasks(whole, currentOccurrence(whole, today))))
      if (!place) return null
      const { createdAt: _createdAt, ...shown } = place
      const item = asListItem('all', today, shown)
      const childNotes = item.children.map(({ taskId }) => noteOf(taskId))
      if (task === root) return { item, note: noteOf(task), childNotes }
      // One deleted by itself is with its parent no more.
      const deleted = [...tasks, ...(whole ? deletedSubtasks(whole, place) : [])]
        .filter(({ taskId }) => taskId === task)
        .map(({ createdAt: _moment, ...subtask }) => asListItem('all', today, subtask))
      const child = item.children.find(({ taskId }) => taskId === task) ?? deleted[0]
      return child ? { item: child, note: noteOf(task), childNotes: [] } : null
    })
  }

  return {
    /** `readTasks` in a transaction of the space. */
    referred,
    async readAssignable() {
      await opened()
      const { projects, labels } = await read(readChoices)
      return { projects: projects.filter(takesTasks), labels }
    },
    async readCatalog() {
      await opened()
      return read(readChoices)
    },
    async findTasks(query) {
      const problem = daysProblem(query)
      if (problem !== null) return { problem }
      await opened()
      const { items, textOf, isFiltered } = await read((tx) => itemsOf(tx, query, todayOf()))
      return askedTasks(items, query, { textOf, isFiltered })
    },
    async readTasks(references) {
      await opened()
      return read((tx) => referred(tx, references))
    },
    async readReport(request) {
      await opened()
      return read((tx) => readReport(tx, request))
    },
    watchTasks: (references, listener, onError) =>
      watch((tx) => referred(tx, references), listener, onError),
  }
}
