import type {
  DetailsRecord,
  ListedRecord,
  OccurrenceRecord,
  SpaceRequest,
  SpaceSnapshot,
  TaskListCounts,
  TaskRecord,
  TaskSpace,
} from '@steady/task-sync'
import { filterKey } from '@steady/task-sync/list-filter'
import { listKey } from '@steady/task-sync/task-list'
import { action, computed, makeObservable, observableRef, observableStruct } from 'mobx'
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

/**
 * The tasks and the occurrences the open screens show, each once, and by their ids the list, the
 * calendar and the details made of them.
 */
export class TasksStore {
  private readonly tasks: EntityMap<TaskRecord, Task>
  private readonly occurrences: EntityMap<OccurrenceRecord, Occurrence>
  private readonly runner = new CommandRunner()
  private read: ReadList | null = null
  /** The groups of the calendar; null while it is not on screen, or not read yet. */
  calendar: SpaceSnapshot['calendar'] = null
  /** What only the details of the open occurrence read. */
  details: DetailsRecord | null = null
  /** The open tasks of each shared list; null until they are known. */
  counts: TaskListCounts | null = null
  /** Whether the space has no task at all; null until it is known. */
  empty: boolean | null = null

  constructor(api: TasksApi, relations: TaskRelations) {
    this.tasks = new EntityMap((data) => new Task(data, api, this.runner, relations))
    this.occurrences = new EntityMap(
      (data) => new Occurrence(data, this.tasks.get(data.taskId)!, api, this.runner),
    )
    makeObservable<this, 'read'>(this, {
      read: observableStruct,
      calendar: observableStruct,
      details: observableStruct,
      counts: observableStruct,
      empty: observableRef,
      rows: computed,
      receive: action,
    })
  }

  task(id: string | null) {
    return this.tasks.get(id)
  }
  occurrence(id: string | null) {
    return this.occurrences.get(id)
  }

  /** The rows of the open list; null until they are known. */
  get rows() {
    return this.read?.rows ?? null
  }
  /** The day the rows were read for, which their days read relative to. */
  get rowsDay() {
    return this.read?.day ?? null
  }

  /**
   * Whether the rows are what `list` shows: `other` list, the same one still under the `previous` filter or
   * on the previous day, or the `current` one.
   */
  rowsOf({ list, today }: Pick<SpaceRequest, 'list' | 'today'>) {
    if (!list || this.read?.key !== listKey(list.list)) return 'other'
    const { filter, day } = this.read
    return filter === filterKey(list.filter) && day === today ? 'current' : 'previous'
  }

  /** How many of the subtasks of a row are done, with the marks the space has not listed yet. */
  progressOf({ progress, children }: Pick<ListedRecord, 'progress' | 'children'>) {
    if (!progress) return null
    let { done } = progress
    for (const { id } of children) {
      const child = this.occurrences.get(id)
      if (child) done += Number(child.completed) - Number(child.listedCompleted)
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
    this.read =
      list && request.list
        ? {
            key: listKey(request.list.list),
            filter: filterKey(request.list.filter),
            day: request.today,
            rows: list,
          }
        : null
    this.calendar = calendar
    this.details = details
    this.counts = counts
    this.empty = empty
  }
}

/** What of a snapshot is of the tasks. */
export type TasksSnapshot = Omit<SpaceSnapshot, 'projects' | 'labels'>
