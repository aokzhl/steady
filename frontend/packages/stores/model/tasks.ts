import type {
  DetailsRecord,
  ListContext,
  ListedRecord,
  OccurrenceRecord,
  SpaceRequest,
  SpaceSnapshot,
  TaskListCounts,
  TaskListItem,
  TaskRecord,
  TaskSpace,
} from '@steady/task-sync'
import { filterKey } from '@steady/task-sync/list-filter'
import { asListItem, listKey } from '@steady/task-sync/task-list'
import {
  action,
  compareStructural,
  computed,
  makeObservable,
  observableRef,
  observableStruct,
} from 'mobx'
import { CommandRunner } from './command-runner.ts'
import { EntityMap } from './entity-map.ts'
import { Occurrence } from './occurrence.ts'
import { Task, type TaskRelations } from './task.ts'

/** The commands on tasks, as the space has them. */
export type TasksApi = Pick<
  TaskSpace,
  | 'renameTask'
  | 'setPriority'
  | 'setTaskProject'
  | 'setTaskLabel'
  | 'deleteTask'
  | 'restoreTask'
  | 'discardRefused'
  | 'setCompleted'
  | 'setSkipped'
  | 'setSchedule'
  | 'moveTask'
>

/** What a command on a task changes, for `TasksStore.problem`. */
export type TaskCommandKind =
  | 'title'
  | 'priority'
  | 'project'
  | 'labels'
  | 'delete'
  | 'restore'
  | 'completed'
  | 'skipped'
  | 'schedule'

/** The rows of the open list with what they were read for. */
type ReadList = { key: string; filter: string; day: string; rows: readonly ListedRecord[] }

/** `next` with the rows of `before` that say the same, or `before` itself if all of them do. */
function withSame(before: readonly ListedRecord[], next: readonly ListedRecord[]) {
  const known = new Map(before.map((row) => [row.id, row]))
  const rows = next.map((row) => {
    const same = known.get(row.id)
    return same && compareStructural(same, row) ? same : row
  })
  const isSame = rows.length === before.length && rows.every((row, at) => row === before[at])
  return isSame ? before : rows
}

/**
 * The tasks and the occurrences the open screens show, each once, and by their ids the list, the
 * calendar and the details made of them.
 */
export class TasksStore {
  private readonly tasks: EntityMap<TaskRecord, Task>
  private readonly occurrences: EntityMap<OccurrenceRecord, Occurrence>
  private readonly runner = new CommandRunner()
  private read: ReadList | null = null
  private period: string | null = null
  private readonly api: TasksApi
  private readonly relations: TaskRelations
  /** The groups of the calendar; null while it is not on screen, or not read yet. */
  calendar: SpaceSnapshot['calendar'] = null
  /** What only the details of the open occurrence read. */
  details: DetailsRecord | null = null
  /** The open tasks of each shared list; null until they are known. */
  counts: TaskListCounts | null = null
  /** Whether the space has no task at all; null until it is known. */
  empty: boolean | null = null

  constructor(api: TasksApi, relations: TaskRelations) {
    this.api = api
    this.relations = relations
    this.tasks = new EntityMap((data) => new Task(data, api, this.runner, relations))
    this.occurrences = new EntityMap(
      (data) => new Occurrence(data, this.tasks.get(data.taskId)!, api, this.runner),
    )
    makeObservable<this, 'read' | 'period'>(this, {
      read: observableRef,
      period: observableRef,
      calendar: observableStruct,
      details: observableStruct,
      counts: observableStruct,
      empty: observableRef,
      rows: computed,
      items: computed,
      calendarItems: computed,
      openDetails: computed,
      receive: action,
    })
  }

  task(id: string | null) {
    return this.tasks.get(id)
  }
  occurrence(id: string | null) {
    return this.occurrences.get(id)
  }

  /**
   * The task for a command: also one no screen shows any more, as a title that is saved while its details
   * close. What such a command changes shows with the next list.
   */
  taskFor(id: string) {
    const gone = { id, title: '', priority: null, projectId: null, labelIds: [] }
    return this.tasks.get(id) ?? new Task(gone, this.api, this.runner, this.relations)
  }
  /** The same for an occurrence, with what is known of it. */
  occurrenceFor(item: Pick<OccurrenceRecord, 'id'> & Partial<OccurrenceRecord>) {
    const known = this.occurrences.get(item.id)
    if (known) return known
    const { taskId = '' } = item
    const gone: OccurrenceRecord = {
      ...{ taskId, completed: false, completedAt: null, skipped: false, scheduledOn: null },
      ...{ plannedTime: null, deletedAt: null, delivery: { state: 'local' }, series: null },
      ...{ ended: null, parent: null },
      ...item,
    }
    return new Occurrence(gone, this.taskFor(taskId), this.api, this.runner)
  }

  /** The rows of the open list; null until they are known. */
  get rows() {
    return this.read?.rows ?? null
  }
  /** What the rows were read for: the key of the list, the one of its filter and the day. */
  get rowsOf() {
    return this.read && { list: this.read.key, filter: this.read.filter, day: this.read.day }
  }
  /**
   * Whether the rows are of the list of `request`, maybe still under its previous filter or on the previous
   * day: they stay until the new ones come, and the ones of another list do not.
   */
  hasRowsOf({ list }: Pick<SpaceRequest, 'list'>) {
    return list !== null && this.read?.key === listKey(list.list)
  }
  isNarrowing({ list }: Pick<SpaceRequest, 'list'>) {
    return list !== null && this.hasRowsOf({ list }) && this.read!.filter !== filterKey(list.filter)
  }
  /** Whether the calendar is still of another period than the one of `request`. */
  isTurning({ period }: Pick<SpaceRequest, 'period'>) {
    return this.period !== (period?.from ?? null)
  }

  /**
   * A row with its records as one plain item, as the lists of the space have them. Whoever shows a single
   * row reads the records of that row alone.
   */
  itemOf(row: ListedRecord): TaskListItem {
    const occurrence = this.occurrences.get(row.id)!
    const { task } = occurrence
    const { project } = task
    return {
      ...occurrence.toJSON(),
      ...{ group: row.group, contextOnly: row.contextOnly, keptForChildren: row.keptForChildren },
      ...{ title: task.title, priority: task.priority },
      project: project && {
        ...{ id: project.id, name: project.name, color: project.color },
        ...{ archived: project.archived, createdAt: project.createdAt },
      },
      labels: task.labels.map(({ id, name, color, createdAt }) => ({ id, name, color, createdAt })),
      progress: this.progressOf(row),
      children: row.children.map((child) => this.itemOf(child)),
    }
  }

  // The same as plain items, for the screens that are not on the models yet.

  get items() {
    return this.rows?.map((row) => this.itemOf(row)) ?? null
  }
  get calendarItems() {
    const { calendar } = this
    if (!calendar) return null
    const itemsOf = (rows: readonly ListedRecord[]) => rows.map((row) => this.itemOf(row))
    return {
      planned: itemsOf(calendar.planned),
      undated: itemsOf(calendar.undated),
      week: itemsOf(calendar.week),
    }
  }
  /**
   * The open details: `item`, the occurrence as it shows now, and the fields the revisions are of, as they
   * were listed. Null until they are read, or without the occurrence.
   */
  get openDetails() {
    const { details } = this
    if (!details) return null
    const { task, listed } = this.occurrences.get(details.id)!
    const place = { group: { kind: 'overdue' }, progress: null } as const
    const flags = { contextOnly: false, keptForChildren: false }
    const row = { id: details.id, children: details.subtasks, ...place, ...flags }
    return {
      ...details,
      item: (list: ListContext, today: string) => asListItem(list, today, this.itemOf(row)),
      listed: {
        ...{ title: task.listed.title, scheduledOn: listed.scheduledOn },
        ...{ plannedTime: listed.plannedTime, series: listed.series, ended: listed.ended },
      },
    }
  }

  /** How many of the subtasks of a row are done, with the marks the space has not listed yet. */
  progressOf({ progress, children }: Pick<ListedRecord, 'progress' | 'children'>) {
    if (!progress) return null
    let { done } = progress
    for (const { id } of children) {
      const child = this.occurrences.get(id)
      if (child) done += Number(child.completed) - Number(child.listed.completed)
    }
    return { ...progress, done }
  }

  /** Why the last command of `kind` was not carried out, with the id of its task or occurrence. */
  problem(kind: TaskCommandKind) {
    return this.runner.problem(kind)
  }

  receive(
    { tasks, occurrences, list, calendar, details, counts, empty }: TasksSnapshot,
    request: SpaceRequest,
  ) {
    // An occurrence takes its task as it is made.
    this.tasks.update(tasks)
    this.occurrences.update(occurrences)
    this.receiveRows(list, request)
    this.calendar = calendar
    this.period = request.period?.from ?? null
    this.details = details
    this.counts = counts
    this.empty = empty
  }

  private receiveRows(list: readonly ListedRecord[] | null, request: SpaceRequest) {
    if (!list || !request.list) {
      this.read = null
      return
    }
    const next = {
      key: listKey(request.list.list),
      filter: filterKey(request.list.filter),
      day: request.today,
      rows: withSame(this.read?.rows ?? [], list),
    }
    if (
      !compareStructural({ ...this.read, rows: null }, { ...next, rows: null }) ||
      next.rows !== this.read?.rows
    )
      this.read = next
  }
}

/** What of a snapshot is of the tasks. */
export type TasksSnapshot = Omit<SpaceSnapshot, 'projects' | 'labels'>
