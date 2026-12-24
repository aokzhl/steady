import { useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { withTaskLabel } from '@steady/task-sync/label'
import { filterKey } from '@steady/task-sync/list-filter'
import { listKey } from '@steady/task-sync/task-list'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { normalTitle } from '@steady/task-sync/task-title'
import {
  createTask,
  moveTask,
  renameTask,
  reopenTasks,
  setTaskCompleted,
  setTaskSkipped,
  setTaskSchedule,
  setTaskLabel,
  setTaskPriority,
  setTaskProject,
  watchTask,
  watchTasksEmpty,
  watchTaskCounts,
  watchTaskList,
  watchFirstLoad,
  type BasedOn,
  type FirstLoad,
  type TaskDetails,
  type ListContext,
  type ListFilter,
  type MovedOccurrence,
  type TaskLabel,
  type TaskListCounts,
  type TaskListItem,
  type TaskPriority,
  type TaskProject,
  type TaskOccurrence,
  type TaskSchedule,
} from '@/shared/api'

/** What the user changes of a task in place, each by a command of its own. */
type ChangedField =
  | 'completed'
  | 'skipped'
  | 'schedule'
  | 'title'
  | 'priority'
  | 'project'
  | 'labels'

/** A change that was not saved: of which occurrence or task, and why the space refused it, if it did. */
type FailedChange = { id: string; refusal: string | null }

type FieldChange = {
  field: ChangedField
  /** The occurrence or the task it changes, by its id. */
  id: string
  /** The part of the field that changes on its own, as one of the labels. */
  part?: string
  /** What a listed task shows of it. */
  shown: Partial<TaskListItem> | ((item: TaskListItem) => Partial<TaskListItem>)
  send: () => Promise<void>
  /** Shows only once it is saved, as text the user still has in its field. */
  onceSaved?: boolean
}

/** A mark and a skip are one choice: the later of them is what shows. */
const changeKey = ({ field, id, part = '' }: Pick<FieldChange, 'field' | 'id' | 'part'>) =>
  `${field === 'skipped' ? 'completed' : field}/${id}/${part}`

/**
 * `next` with the items of `before` that are the same: every list comes whole, and only the rows of what has
 * changed are drawn again.
 */
export function withSame(before: readonly TaskListItem[], next: TaskListItem[]) {
  const known = new Map(before.map((item) => [item.id, item]))
  return next.map((item) => {
    const same = known.get(item.id)
    return same && JSON.stringify(same) === JSON.stringify(item) ? same : item
  })
}

/**
 * The changes of tasks whose result arrives through the live list, all in one collection. Until
 * then the screen keeps showing the requested values instead of flipping back; a failed command
 * drops its own and reports itself.
 */
function useListedChanges() {
  /** The requested changes the live list may not show yet, by `changeKey`. */
  const [requested, setRequested] = useState<
    ReadonlyMap<string, { change: FieldChange; settled: boolean }>
  >(new Map())
  const [failed, setFailed] = useState<Partial<Record<ChangedField, FailedChange>>>({})
  const { mutateAsync } = useMutation({
    mutationFn: ({ send }: FieldChange) => send(),
    onMutate(change) {
      setFailed(({ [change.field]: _previous, ...others }) => others)
      if (!change.onceSaved)
        setRequested((current) =>
          new Map(current).set(changeKey(change), { change, settled: false }),
        )
    },
    onSuccess: (_result, change) =>
      setRequested((current) =>
        change.onceSaved || current.get(changeKey(change))?.change === change
          ? new Map(current).set(changeKey(change), { change, settled: true })
          : current,
      ),
    onError(error, change) {
      setFailed((current) => ({
        ...current,
        [change.field]: { id: change.id, refusal: refusalOf(error) },
      }))
      setRequested((current) => {
        const others = new Map(current)
        others.delete(changeKey(change))
        return others
      })
    },
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  // A list sent after the command committed already shows its change.
  const listed = useCallback(
    () =>
      setRequested((current) => new Map([...current].filter(([_key, { settled }]) => !settled))),
    [],
  )
  /** The listed task with what was requested of it and of its subtasks. */
  const show = useCallback(
    (item: TaskListItem) => {
      const own = (item: TaskListItem) =>
        [...requested.values()]
          .filter(({ change }) => change.id === item.id || change.id === item.taskId)
          .reduce((shown, { change }) => {
            const requested =
              typeof change.shown === 'function' ? change.shown(shown) : change.shown
            return { ...shown, ...requested }
          }, item)
      const isAsked = ({ id, taskId }: TaskListItem) =>
        [...requested.values()].some(({ change }) => change.id === id || change.id === taskId)
      // The others are the same ones, so their rows are not drawn again.
      if (requested.size === 0 || ![item, ...item.children].some(isAsked)) return item
      const children = item.children.map(own)
      const marked = (items: readonly TaskListItem[]) =>
        items.filter(({ completed }) => completed).length
      // A filter may leave some of the subtasks out, which are counted too.
      const progress = item.progress && {
        ...item.progress,
        done: item.progress.done + marked(children) - marked(item.children),
      }
      return { ...own(item), children, progress }
    },
    [requested],
  )
  /** Whether the mark of the occurrence `id` is requested here, and not one of another device. */
  const isMarking = useCallback(
    (id: string) => requested.has(changeKey({ field: 'completed', id })),
    [requested],
  )
  return {
    listed,
    show,
    isMarking,
    /** Sends the change; true once the local copy holds it. */
    async change(change: FieldChange) {
      try {
        await mutateAsync(change)
        return true
      } catch {
        return false
      }
    },
    failed,
  }
}

/**
 * Every field of the occurrence `id`, how far each got on its way to Focus and their revisions,
 * live, for its details. Null until it is known. A new `opening` of the space watches it anew.
 */
/** The occurrence `id` as it is now; null if it is gone or cannot be read. */
export const readTask = (scope: string, id: string) =>
  new Promise<TaskDetails | null>((resolve) => {
    const stop = watchTask(scope, id, (details) => {
      stop()
      resolve(details)
    })
  })

export function useSelectedDetails(scope: string, id: string | null, opening: number) {
  const [details, setDetails] = useState<TaskDetails | null>(null)
  useEffect(() => {
    if (id !== null) return watchTask(scope, id, setDetails)
  }, [scope, id, opening])
  if (details === null || details.id === id) return details
  // What was read of the task before is old once it is selected again.
  setDetails(null)
  return null
}

/**
 * The list `list` under `filter` for the local day `today` in the space of `scope`, the guest's or the
 * account's, with the counts of the sidebar, live from its local file. A new day or list is
 * watched anew: after midnight the items stay those of the `day` they were read for until the
 * new ones arrive, and nothing is without a list. Commands keep what the user typed when they fail, so
 * the user can repeat them.
 */
export function useTaskSpace(
  scope: string,
  list: ListContext | null,
  filter: ListFilter,
  today: string,
) {
  const place = list && listKey(list)
  const narrowed = filterKey(filter)
  const [listed, setListed] = useState<{
    place: string | null
    narrowed: string
    day: string
    items: TaskListItem[]
  } | null>(null)
  const [failed, setFailed] = useState(false)
  /** Whether the space has no task at all; null until it is known. */
  const [empty, setEmpty] = useState<boolean | null>(null)
  /** Whether the account's tasks have reached this Mac; null until it is known. */
  const [firstLoad, setFirstLoad] = useState<FirstLoad | null>(null)
  /** The openings of the space by `reopen`; each one starts the watches anew. */
  const [opening, setOpening] = useState(0)
  const [counts, setCounts] = useState<TaskListCounts | null>(null)
  const { listed: changesListed, show, isMarking, change, failed: notSaved } = useListedChanges()
  useEffect(() => {
    if (list === null) return
    return watchTaskList(
      scope,
      list,
      today,
      (next) => {
        setFailed(next === null)
        if (!next) return
        setListed((before) => ({
          ...{ place, narrowed, day: today },
          items: before ? withSame(before.items, next) : next,
        }))
        changesListed()
      },
      filter,
    )
  }, [scope, list, filter, place, narrowed, today, opening, changesListed])
  useEffect(() => watchTaskCounts(scope, today, setCounts), [scope, today, opening])
  // The list reports a space that cannot be read.
  useEffect(() => watchTasksEmpty(scope, (next) => setEmpty(next ?? false)), [scope, opening])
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
  // Opens the space anew after it could not be read, then `restore` and the watches with it: also
  // after a refusal, which they report. The failure shows until the list answers.
  const reopen = useMutation({
    mutationFn: async (restore: () => Promise<void>) => {
      await reopenTasks(scope).catch(() => {})
      await restore()
    },
    onSettled: () => setOpening((openings) => openings + 1),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  // Without a list nobody follows its items: it is read anew when it is back.
  if (place === null && listed !== null) setListed(null)
  // The items of another list are not shown while the new ones are read. The ones of this list under
  // another filter are: the list stays in its place, and so does the focus.
  const items = listed && place !== null && listed.place === place ? listed.items : null
  const shown = useMemo(() => items && items.map(show), [items, show])
  return {
    items: shown,
    /** Whether the items are still of the previous filter, while the ones of this one are read. */
    narrowing: items !== null && listed?.narrowed !== narrowed,
    /** Which list, filter and day the items are of. */
    itemsOf: items && listed ? [listed.place, listed.narrowed, listed.day].join(' ') : '',
    isMarking,
    /** A task the list does not show, with what was requested of it. */
    withRequested: show,
    /** The day the items were read for, which their days read relative to. */
    day: items && listed ? listed.day : today,
    failed,
    /** Tells that a watch of the space sent what it shows, with every change saved until then. */
    changesListed,
    empty,
    firstLoad,
    reopen,
    counts,
    create,
    opening,
    /** The last change of each field that was not saved; none after a saved one. */
    notSaved,
    setCompleted: (id: string, completed: boolean) =>
      change({
        field: 'completed',
        id,
        // A mark takes the place of the skip of a week.
        shown: { completed, skipped: false },
        send: () => setTaskCompleted(scope, id, completed),
      }),
    /** Skips an occurrence of a week, or takes the skip back: one choice with its mark. */
    setSkipped: (id: string, skipped: boolean) =>
      change({
        field: 'skipped',
        id,
        shown: { completed: false, skipped },
        send: () => setTaskSkipped(scope, id, skipped),
      }),
    /**
     * Tells whether the schedule is saved, and which occurrence goes on once the task repeats so that
     * the lists show this one no more.
     */
    async saveSchedule(id: string, schedule: TaskSchedule, basedOn: BasedOn) {
      let next: TaskOccurrence | null = null
      const saved = await change({
        field: 'schedule',
        id,
        shown: { scheduledOn: schedule.day, plannedTime: schedule.plannedTime },
        async send() {
          next = await setTaskSchedule(scope, id, schedule, basedOn)
        },
      })
      return { saved, next: next as TaskOccurrence | null }
    },
    /** Moves an occurrence to another day, or to none, alone; the move to undo, null if it is not saved. */
    async saveMove(move: MovedOccurrence) {
      let made: MovedOccurrence | null = null
      const { occurrence, from, to } = move
      await change({
        field: 'schedule',
        id: occurrence,
        shown: {
          scheduledOn: to,
          ...(move.plannedTime === undefined ? {} : { plannedTime: null }),
        },
        async send() {
          made = await moveTask(scope, { occurrence, from, to })
        },
      })
      return made as MovedOccurrence | null
    },
    // The title, the priority, the project and the labels are the task's, so their changes go by its id.
    saveTitle: (task: string, title: string, basedOn: number | undefined) =>
      change({
        field: 'title',
        id: task,
        shown: { title: normalTitle(title) },
        send: () => renameTask(scope, task, normalTitle(title), basedOn),
        onceSaved: true,
      }),
    savePriority: (task: string, priority: TaskPriority | null) =>
      change({
        field: 'priority',
        id: task,
        shown: { priority },
        send: () => setTaskPriority(scope, task, priority),
      }),
    saveProject: (task: string, project: TaskProject | null) =>
      change({
        field: 'project',
        id: task,
        shown: { project },
        send: () => setTaskProject(scope, task, project?.id ?? null),
      }),
    /** Gives the task a label or takes it away; several may change at once. */
    saveLabel: (task: string, label: TaskLabel, given: boolean) =>
      change({
        field: 'labels',
        id: task,
        part: label.id,
        shown: ({ labels }) => ({ labels: withTaskLabel(labels, label, given) }),
        send: () => setTaskLabel(scope, task, label.id, given),
      }),
  }
}
