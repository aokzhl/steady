import type {
  DetailsRecord,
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
import { progressOf } from '@steady/task-sync/subtask'
import { listKey } from '@steady/task-sync/task-list'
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
import { compareOpened, OpenedTask, withMarks } from './opened-task.ts'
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
  /** The occurrence `details` were read for, also one the space does not have; null for none. */
  detailsOf: string | null = null
  /** The open tasks of each shared list; null until they are known. */
  counts: TaskListCounts | null = null
  /** Whether the space has no task at all; null until it is known. */
  empty: boolean | null = null
  /** Whether there are done tasks older than the rows, see `SpaceStore.showMore`. */
  hasMore = false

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
      detailsOf: observableRef,
      counts: observableStruct,
      empty: observableRef,
      hasMore: observableRef,
      rows: computed,
      items: computed,
      openedDetails: computed({ equals: compareOpened }),
      forgetRows: action,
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
  // A task with its subtasks for the details, from where it is known.

  /** A task or a subtask of the open list. */
  openedRow(row: ListedRecord) {
    const { progress, contextOnly } = row
    const occurrence = this.occurrences.get(row.id)!
    const subtasks = this.occurrences.pick(row.children.map(({ id }) => id))
    return new OpenedTask({ occurrence, subtasks, progress, contextOnly })
  }
  /** The one of `details` with every subtask it has; null until they are read. */
  get openedDetails() {
    const { details } = this
    const occurrence = details && this.occurrences.get(details.id)
    if (!occurrence) return null
    const subtasks = this.occurrences.pick(details.subtasks.map(({ id }) => id))
    const progress = progressOf(subtasks.map(({ listed }) => listed))
    return new OpenedTask({ occurrence, subtasks, progress })
  }
  /** One the space may not have told of yet, as after a search or a creation: by what is known of it. */
  openedItem(item: TaskListItem): OpenedTask {
    const { children, progress, contextOnly } = item
    const subtasks = children.map((child) => this.known(child))
    return new OpenedTask({ occurrence: this.known(item), subtasks, progress, contextOnly })
  }
  /** The task of a subtask as far as the subtask tells of it; null for any other. */
  openedParent(subtask: Occurrence): OpenedTask | null {
    const { parent, task } = subtask
    if (!parent) return null
    const { id, taskId, title, completed, deletedAt } = parent
    const occurrence =
      this.occurrences.get(id) ??
      this.standIn(
        { id: taskId, title, priority: null, projectId: task.projectId, labelIds: [] },
        {
          // Its day and its rule are the ones of the subtask.
          ...subtask.toJSON(),
          ...{ id, taskId, completed, completedAt: null, deletedAt, parent: null },
        },
      )
    return new OpenedTask({ occurrence })
  }

  /** The record of `item`, or one that stands in for it until the space tells of it. */
  private known(item: TaskListItem) {
    const { id, taskId, title, priority, project, labels } = item
    const labelIds = labels.map((label) => label.id)
    return (
      this.occurrences.get(id) ??
      this.standIn({ id: taskId, title, priority, projectId: project?.id ?? null, labelIds }, item)
    )
  }
  private standIn(task: TaskRecord, occurrence: OccurrenceRecord) {
    const own = this.tasks.get(task.id) ?? new Task(task, this.api, this.runner, this.relations)
    return new Occurrence(occurrence, own, this.api, this.runner)
  }

  /** How many of the subtasks of a row are done, with the marks the space has not listed yet. */
  progressOf({ progress, children }: Pick<ListedRecord, 'progress' | 'children'>) {
    return progress && withMarks(progress, this.occurrences.pick(children.map(({ id }) => id)))
  }

  /** Why the last command of `kind` was not carried out, with the id of its task or occurrence. */
  problem(kind: TaskCommandKind) {
    return this.runner.problem(kind)
  }

  /** The rows are not to show any more, though the next ones may be of the same list. */
  forgetRows() {
    this.read = null
  }
  receive(
    { tasks, occurrences, list, hasMore, calendar, details, counts, empty }: TasksSnapshot,
    request: SpaceRequest,
  ) {
    // An occurrence takes its task as it is made.
    this.tasks.update(tasks)
    this.occurrences.update(occurrences)
    this.receiveRows(list, request)
    this.hasMore = hasMore
    this.receiveCalendar(calendar)
    this.period = request.period?.from ?? null
    this.details = details
    this.detailsOf = request.occurrence
    this.counts = counts
    this.empty = empty
  }

  private receiveCalendar(next: SpaceSnapshot['calendar']) {
    if (!next) {
      this.calendar = null
      return
    }
    const { planned = [], undated = [], week = [] } = this.calendar ?? {}
    // A task goes from group to group with its row.
    const known = [...planned, ...undated, ...week]
    this.calendar = {
      planned: [...withSame(known, next.planned)],
      undated: [...withSame(known, next.undated)],
      week: [...withSame(known, next.week)],
    }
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
