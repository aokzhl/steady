import { useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  createTask,
  reopenTasks,
  setTaskCompleted,
  setTaskPlannedTime,
  watchTasksEmpty,
  watchTaskCounts,
  watchTaskList,
  watchFirstLoad,
  type FirstLoad,
  type TaskList,
  type TaskListCounts,
  type TaskListItem,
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
 * requested value instead of flipping back; a failed command drops it and reports itself.
 */
function useListedChange<T>(send: (id: string, value: T) => Promise<void>) {
  const [requested, setRequested] = useState<Requested<T>>(new Map())
  const mutation = useMutation({
    mutationFn: ({ id, value }: { id: string; value: T }) => send(id, value),
    onMutate: ({ id, value }) =>
      setRequested((current) => new Map(current).set(id, { value, settled: false })),
    onSuccess: (_result, { id, value }) =>
      setRequested((current) =>
        current.get(id)?.value === value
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
  return { mutation, requested, listed }
}

/**
 * The list `list` for the local day `today` in the space of `scope`, the guest's or the
 * account's, with the counts of the sidebar, live from its local file. A new day or list is
 * watched anew: after midnight the items stay those of the `day` they were read for until the
 * new ones arrive, and nothing is without a list. Commands keep what the user typed when they fail, so
 * the user can repeat them.
 */
export function useTaskSpace(scope: string, list: TaskList | null, today: string) {
  const [listed, setListed] = useState<{
    list: TaskList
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
  const times = useListedChange((id, minutes: number | null) =>
    setTaskPlannedTime(scope, id, minutes),
  )
  const { listed: markListed } = marks
  const { listed: timeListed } = times
  useEffect(() => {
    if (list === null) return
    return watchTaskList(scope, list, today, (next) => {
      setFailed(next === null)
      if (!next) return
      setListed({ list, day: today, items: next })
      markListed()
      timeListed()
    })
  }, [scope, list, today, opening, markListed, timeListed])
  useEffect(() => watchTaskCounts(scope, today, setCounts), [scope, today, opening])
  // The list reports a space that cannot be read.
  useEffect(() => watchTasksEmpty(scope, (next) => setEmpty(next ?? false)), [scope, opening])
  useEffect(() => watchFirstLoad(scope, (next) => setFirstLoad(next ?? 'loaded')), [scope, opening])
  // The new task arrives through the live list, so the command keeps only the created one.
  const create = useMutation({
    mutationFn: (input: { title: string; day: string | null }) => createTask(scope, input),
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
  const items = listed?.list === list ? listed.items : null
  const shown = useMemo(
    () =>
      items &&
      items.map((item) => {
        const mark = marks.requested.get(item.id)
        const time = times.requested.get(item.id)
        return {
          ...item,
          ...(mark ? { completed: mark.value } : {}),
          ...(time ? { plannedTime: time.value } : {}),
        }
      }),
    [items, marks.requested, times.requested],
  )
  /** Saves the planned time; true once the local copy holds it. */
  async function saveTime(id: string, minutes: number | null) {
    try {
      await times.mutation.mutateAsync({ id, value: minutes })
      return true
    } catch {
      return false
    }
  }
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
    saveTime,
    /** The occurrence whose time was not saved the last time; null after a saved one. */
    timeFailed: times.mutation.isError ? times.mutation.variables.id : null,
  }
}
