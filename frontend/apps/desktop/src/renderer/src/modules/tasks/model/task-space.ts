import { useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { listKey } from '@steady/task-sync/task-list'
import { normalTitle } from '@steady/task-sync/task-title'
import {
  createTask,
  renameTask,
  reopenTasks,
  setTaskCompleted,
  setTaskSchedule,
  setTaskPriority,
  setTaskProject,
  watchTask,
  watchTasksEmpty,
  watchTaskCounts,
  watchTaskList,
  watchFirstLoad,
  type FirstLoad,
  type TaskDetails,
  type ListContext,
  type TaskListCounts,
  type TaskListItem,
  type TaskPriority,
  type TaskProject,
  type TaskSchedule,
} from '@/shared/api'

/** A change the user made that the live list may not show yet. */
type Requested<T> = ReadonlyMap<string, { value: T; settled: boolean }>

function keepRequested<T>(
  requested: Requested<T>,
  keep: (id: string, settled: boolean) => boolean,
) {
  return new Map([...requested].filter(([id, { settled }]) => keep(id, settled)))
}

/**
 * A command whose result arrives through the live list. Until then the screen keeps showing the
 * requested value instead of flipping back; a failed command drops it and reports itself. With
 * `saved` it shows the value only once it is saved, as text the user still has in its field.
 */
function useListedChange<T>(
  send: (id: string, value: T) => Promise<void>,
  { saved = false }: { saved?: boolean } = {},
) {
  const [requested, setRequested] = useState<Requested<T>>(new Map())
  const mutation = useMutation({
    mutationFn: ({ id, value }: { id: string; value: T }) => send(id, value),
    onMutate({ id, value }) {
      if (!saved) setRequested((current) => new Map(current).set(id, { value, settled: false }))
    },
    onSuccess: (_result, { id, value }) =>
      setRequested((current) =>
        saved || current.get(id)?.value === value
          ? new Map(current).set(id, { value, settled: true })
          : current,
      ),
    onError: (_error, { id }) =>
      setRequested((current) => keepRequested(current, (other) => other !== id)),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  // A list sent after the command committed already shows its change.
  const listed = useCallback(
    () => setRequested((current) => keepRequested(current, (_id, settled) => !settled)),
    [],
  )
  /** Sends the change; true once the local copy holds it. */
  async function change(id: string, value: T) {
    try {
      await mutation.mutateAsync({ id, value })
      return true
    } catch {
      return false
    }
  }
  return {
    mutation,
    requested,
    listed,
    change,
    /** The id whose change was not saved the last time; null after a saved one. */
    failed: mutation.isError ? mutation.variables.id : null,
  }
}

/**
 * Every field of the occurrence `id`, how far each got on its way to Focus and their revisions,
 * live, for its details. Null until it is known. A new `opening` of the space watches it anew.
 */
export function useSelectedDetails(scope: string, id: string | null, opening: number) {
  const [details, setDetails] = useState<TaskDetails | null>(null)
  useEffect(() => {
    if (id !== null) return watchTask(scope, id, setDetails)
  }, [scope, id, opening])
  return details !== null && details.id === id ? details : null
}

/**
 * The list `list` for the local day `today` in the space of `scope`, the guest's or the
 * account's, with the counts of the sidebar, live from its local file. A new day or list is
 * watched anew: after midnight the items stay those of the `day` they were read for until the
 * new ones arrive, and nothing is without a list. Commands keep what the user typed when they fail, so
 * the user can repeat them.
 */
export function useTaskSpace(scope: string, list: ListContext | null, today: string) {
  const [listed, setListed] = useState<{
    list: ListContext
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
  const marks = useListedChange((id, completed: boolean) => setTaskCompleted(scope, id, completed))
  const schedules = useListedChange(
    (id, { schedule, basedOn }: { schedule: TaskSchedule; basedOn: number | undefined }) =>
      setTaskSchedule(scope, id, schedule, basedOn),
  )
  // The title and the priority are the task's, so their changes go by its id.
  const titles = useListedChange(
    (task, { title, basedOn }: { title: string; basedOn: number | undefined }) =>
      renameTask(scope, task, title, basedOn),
    { saved: true },
  )
  const priorities = useListedChange((task, priority: TaskPriority | null) =>
    setTaskPriority(scope, task, priority),
  )
  const placements = useListedChange((task, project: TaskProject | null) =>
    setTaskProject(scope, task, project?.id ?? null),
  )
  const { listed: markListed } = marks
  const { listed: scheduleListed } = schedules
  const { listed: titleListed } = titles
  const { listed: priorityListed } = priorities
  const { listed: placementListed } = placements
  useEffect(() => {
    if (list === null) return
    return watchTaskList(scope, list, today, (next) => {
      setFailed(next === null)
      if (!next) return
      setListed({ list, day: today, items: next })
      markListed()
      scheduleListed()
      titleListed()
      priorityListed()
      placementListed()
    })
  }, [
    scope,
    list,
    today,
    opening,
    markListed,
    scheduleListed,
    titleListed,
    priorityListed,
    placementListed,
  ])
  useEffect(() => watchTaskCounts(scope, today, setCounts), [scope, today, opening])
  // The list reports a space that cannot be read.
  useEffect(() => watchTasksEmpty(scope, (next) => setEmpty(next ?? false)), [scope, opening])
  useEffect(() => watchFirstLoad(scope, (next) => setFirstLoad(next ?? 'loaded')), [scope, opening])
  // The new task arrives through the live list, so the command keeps only the created one.
  const create = useMutation({
    mutationFn: (input: { title: string; day: string | null; project: string | null }) =>
      createTask(scope, input),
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
  const complete = {
    ...marks.mutation,
    mutate: ({ id, completed }: { id: string; completed: boolean }) =>
      marks.mutation.mutate({ id, value: completed }),
  }
  // The items of another list are not shown while the new ones are read.
  const items = listed && list && listKey(listed.list) === listKey(list) ? listed.items : null
  const shown = useMemo(
    () =>
      items &&
      items.map((item) => {
        const mark = marks.requested.get(item.id)
        const planned = schedules.requested.get(item.id)?.value.schedule
        const title = titles.requested.get(item.taskId)
        const priority = priorities.requested.get(item.taskId)
        const placement = placements.requested.get(item.taskId)
        return {
          ...item,
          ...(mark ? { completed: mark.value } : {}),
          ...(planned ? { scheduledOn: planned.day, plannedTime: planned.plannedTime } : {}),
          ...(title ? { title: title.value.title } : {}),
          ...(priority ? { priority: priority.value } : {}),
          ...(placement ? { project: placement.value } : {}),
        }
      }),
    [
      items,
      marks.requested,
      schedules.requested,
      titles.requested,
      priorities.requested,
      placements.requested,
    ],
  )
  return {
    items: shown,
    /** The day the items were read for, which their days read relative to. */
    day: items && listed ? listed.day : today,
    failed,
    empty,
    firstLoad,
    reopen,
    counts,
    create,
    complete,
    opening,
    saveSchedule: (id: string, schedule: TaskSchedule, basedOn: number | undefined) =>
      schedules.change(id, { schedule, basedOn }),
    scheduleFailed: schedules.failed,
    saveTitle: (task: string, title: string, basedOn: number | undefined) =>
      titles.change(task, { title: normalTitle(title), basedOn }),
    savePriority: priorities.change,
    priorityFailed: priorities.failed,
    saveProject: placements.change,
    projectFailed: placements.failed,
  }
}
