import type { LabelListItem } from './label.ts'
import type { ListFilter } from './list-filter.ts'
import type { ProjectListItem } from './project.ts'
import type { TaskDetails } from './task-schema.ts'
import type { ListContext, TaskListCounts, TaskListItem } from './task-lists.ts'

// What the open screens show of a space, each record once by its id: the lists have only the ids, so a
// task that shows in the list, in the calendar and in its details is one record. Pure: no database, no
// platform.

/** What of a space is on screen. Null is not on screen, so it is not read. */
export type SpaceRequest = {
  /** The local day the lists are of, `YYYY-MM-DD`. */
  today: string
  list: {
    list: ListContext
    filter: ListFilter
    /** How many of the done tasks to show, the last marked first; all of them without it. */
    most?: number
  } | null
  /** The days of the calendar, 42 at most, as in `TaskSpace.watchPeriod`. */
  period: { from: string; through: string } | null
  /** The occurrence whose details are open. */
  occurrence: string | null
}

/** What all the occurrences of a task share. */
export type TaskRecord = Pick<TaskListItem, 'title' | 'priority'> & {
  id: string
  /** Of a subtask it is the one of its parent. */
  projectId: string | null
  labelIds: readonly string[]
}

/** One occurrence of a task, also a day of a series that has no row and is only computed. */
export type OccurrenceRecord = Pick<
  TaskListItem,
  | 'id'
  | 'taskId'
  | 'completed'
  | 'completedAt'
  | 'skipped'
  | 'scheduledOn'
  | 'plannedTime'
  | 'deletedAt'
  | 'delivery'
  | 'series'
  | 'ended'
  | 'parent'
  | 'worked'
>

/** The place of an occurrence in a list: what the list says of it, not the task. */
export type ListedRecord = Pick<
  TaskListItem,
  'id' | 'group' | 'progress' | 'contextOnly' | 'keptForChildren'
> & {
  /** The subtasks the list shows under it. */
  children: readonly ListedRecord[]
}

/** What only the details read. */
export type DetailsRecord = Pick<
  TaskDetails,
  'id' | 'note' | 'pomodoroPlan' | 'parentPlan' | 'deliveries' | 'revisions'
> & { subtasks: readonly ListedRecord[] }

export type SpaceSnapshot = {
  /** Every project, archived ones too, and every label, in order. */
  projects: ProjectListItem[]
  labels: LabelListItem[]
  /** The ones the lists below name, with their subtasks. */
  tasks: TaskRecord[]
  occurrences: OccurrenceRecord[]
  list: ListedRecord[] | null
  /** Whether there are done tasks older than the ones of the list, see `SpaceRequest.list`. */
  hasMore: boolean
  calendar: Record<'planned' | 'undated' | 'week', ListedRecord[]> | null
  /** Null also once the space has no such occurrence. */
  details: DetailsRecord | null
  counts: TaskListCounts
  /** Whether the space has no task at all but deleted ones. */
  empty: boolean
}

const taskRecord = ({ taskId, title, priority, project, labels }: TaskListItem): TaskRecord => ({
  id: taskId,
  title,
  priority,
  projectId: project?.id ?? null,
  labelIds: labels.map(({ id }) => id),
})

const occurrenceRecord = (item: TaskListItem): OccurrenceRecord => ({
  id: item.id,
  taskId: item.taskId,
  completed: item.completed,
  completedAt: item.completedAt,
  skipped: item.skipped,
  scheduledOn: item.scheduledOn,
  plannedTime: item.plannedTime,
  deletedAt: item.deletedAt,
  delivery: item.delivery,
  series: item.series,
  ended: item.ended,
  parent: item.parent,
  ...(item.worked === undefined ? {} : { worked: item.worked }),
})

/** Collects the records of items and gives the places of the items instead of them. */
export function createRecords() {
  const tasks = new Map<string, TaskRecord>()
  const occurrences = new Map<string, OccurrenceRecord>()
  const place = (item: TaskListItem): ListedRecord => {
    if (!tasks.has(item.taskId)) tasks.set(item.taskId, taskRecord(item))
    if (!occurrences.has(item.id)) occurrences.set(item.id, occurrenceRecord(item))
    const { id, group, progress, contextOnly, keptForChildren, children } = item
    return { id, group, progress, contextOnly, keptForChildren, children: children.map(place) }
  }
  return {
    place: (items: readonly TaskListItem[]) => items.map(place),
    get all() {
      return { tasks: [...tasks.values()], occurrences: [...occurrences.values()] }
    },
  }
}
