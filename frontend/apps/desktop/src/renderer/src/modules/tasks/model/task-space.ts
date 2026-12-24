import { useMutation } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import type { SpaceStore, TaskCommandKind } from '@steady/stores'
import { hasOpen } from '@steady/task-sync/subtask'
import { normalTitle } from '@steady/task-sync/task-title'
import {
  createTask,
  reopenTasks,
  watchFirstLoad,
  watchTask,
  type BasedOn,
  type FirstLoad,
  type MovedOccurrence,
  type PeriodTasks,
  type TaskDetails,
  type TaskLabel,
  type TaskListItem,
  type TaskPriority,
  type TaskProject,
  type TaskSchedule,
} from '@/shared/api'

/** A change that was not saved: of which occurrence or task, and why the space refused it, if it did. */
type FailedChange = { id: string; refusal: string | null }

/** The occurrence `id` as it is now; null if it is gone or cannot be read. */
export const readTask = (scope: string, id: string) =>
  new Promise<TaskDetails | null>((resolve) => {
    const stop = watchTask(scope, id, (details) => {
      stop()
      resolve(details)
    })
  })

const inOrder = (a: TaskListItem, b: TaskListItem) =>
  (a.scheduledOn ?? '').localeCompare(b.scheduledOn ?? '') ||
  (a.plannedTime ?? 1440) - (b.plannedTime ?? 1440)

/** The groups of the calendar: a task that is being moved, or marked, is where it will be at once. */
function periodOf(items: PeriodTasks): PeriodTasks {
  const all = [...items.planned, ...items.undated, ...items.week]
  const without = all.filter((item) => item.scheduledOn === null && hasOpen(item))
  return {
    planned: all.filter((item) => item.scheduledOn !== null).sort(inOrder),
    undated: without.filter((item) => !item.series),
    week: without.filter((item) => item.series),
  }
}

/**
 * The tasks of the stores `space` for the screens that are not on the models yet: plain items, with the
 * commands by the ids. Call it in an observer. A screen that moves to the models takes `useSpace`
 * instead.
 */
export function useTaskSpace(scope: string, space: SpaceStore) {
  const { tasks, request, today } = space
  /** Whether the account's tasks have reached this Mac; null until it is known. */
  const [firstLoad, setFirstLoad] = useState<FirstLoad | null>(null)
  /** The openings of the space by `reopen`; each one starts the watches anew. */
  const [opening, setOpening] = useState(0)
  useEffect(() => space.watch(), [space, opening])
  useEffect(() => watchFirstLoad(scope, (next) => setFirstLoad(next ?? 'loaded')), [scope, opening])
  // The new task arrives through the live list, so the command keeps only the created one.
  const create = useMutation({
    mutationFn: (input: {
      title: string
      day: string | null
      project: string | null
      labels: readonly string[]
    }) => createTask(scope, input),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  // Opens the space anew after it could not be read, then the place and the watches with it: also
  // after a refusal, which they report. The failure shows until the list answers.
  const reopen = useMutation({
    mutationFn: async () => {
      await reopenTasks(scope).catch(() => {})
      await space.place.restore()
    },
    onSettled: () => setOpening((openings) => openings + 1),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  const failed = (kind: TaskCommandKind): FailedChange | undefined => {
    const problem = tasks.problem(kind)
    return problem ? { id: problem.id, refusal: problem.refused ? problem.text : null } : undefined
  }
  const { rowsOf, calendarItems } = tasks
  // The rows of another list are not shown while the new ones are read.
  const hasRows = tasks.hasRowsOf(request)
  const calendar = useMemo(() => calendarItems && periodOf(calendarItems), [calendarItems])
  return {
    /** Null until they are read, and while another module than the tasks is open. */
    items: hasRows ? tasks.items : null,
    /** Whether the items are still of the previous filter, while the ones of this one are read. */
    narrowing: tasks.isNarrowing(request),
    /** Which list, filter and day the items are of. */
    itemsOf: hasRows && rowsOf ? [rowsOf.list, rowsOf.filter, rowsOf.day].join(' ') : '',
    /** The day the items were read for, which their days read relative to. */
    day: hasRows && rowsOf ? rowsOf.day : today,
    /**
     * The tasks of the days on screen in the calendar. The previous ones stay until the ones of a new
     * period come, so `items` may lack some of its days while `reading`.
     */
    period: {
      items: calendar,
      reading: tasks.isTurning(request),
      failed: space.isUnreadable,
    },
    isMarking: (id: string) => tasks.occurrence(id)?.isMarking ?? false,
    failed: space.isUnreadable && request.list !== null,
    /** Whether the space has no task at all; null until it is known. */
    empty: tasks.empty,
    firstLoad,
    reopen,
    counts: tasks.counts,
    create,
    opening,
    /** The last change of each field that was not saved; none after a saved one. */
    notSaved: {
      completed: failed('completed'),
      skipped: failed('skipped'),
      schedule: failed('schedule'),
      title: failed('title'),
      priority: failed('priority'),
      project: failed('project'),
      labels: failed('labels'),
    },
    // Each command tells whether it is saved.
    setCompleted: (id: string, completed: boolean) =>
      tasks.occurrenceFor({ id }).setCompleted(completed),
    /** Skips an occurrence of a week, or takes the skip back: one choice with its mark. */
    setSkipped: (id: string, skipped: boolean) => tasks.occurrenceFor({ id }).setSkipped(skipped),
    /**
     * Tells whether the schedule is saved, and which occurrence goes on once the task repeats so that
     * the lists show this one no more.
     */
    async saveSchedule(id: string, schedule: TaskSchedule, basedOn: BasedOn) {
      const saved = await tasks.occurrenceFor({ id }).setSchedule(schedule, basedOn)
      return { saved: saved !== null, next: saved?.next ?? null }
    },
    /** Moves an occurrence to another day, or to none, alone; the move to undo, null if it is not saved. */
    saveMove: (item: TaskListItem, day: string | null): Promise<MovedOccurrence | null> =>
      tasks.occurrenceFor(item).move(day),
    // The title, the priority, the project and the labels are the task's, so their changes go by its id.
    saveTitle: (task: string, title: string, basedOn: number | undefined) =>
      tasks.taskFor(task).rename(normalTitle(title), basedOn),
    savePriority: (task: string, priority: TaskPriority | null) =>
      tasks.taskFor(task).setPriority(priority),
    saveProject: (task: string, project: TaskProject | null) =>
      tasks.taskFor(task).setProject(project?.id ?? null),
    /** Gives the task a label or takes it away; several may change at once. */
    saveLabel: (task: string, label: TaskLabel, given: boolean) =>
      tasks.taskFor(task).setLabel(label.id, given),
  }
}
