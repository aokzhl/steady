import { useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  createTask,
  setTaskCompleted,
  setTaskPlannedTime,
  watchDayTasks,
  type TaskOccurrence,
} from '@/shared/api'

/** A change the user made that the live list may not show yet. */
type Requested<T> = ReadonlyMap<string, { value: T; settled: boolean }>

function keepRequested<T>(
  requested: Requested<T>,
  keep: (id: string, settled: boolean) => boolean,
) {
  return new Map([...requested].filter(([id, { settled }]) => keep(id, settled)))
}

function localDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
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
 * Tasks for today in the space of `scope`, the guest's or the account's, live from its local
 * file. Commands keep what the user typed when they fail, so the user can repeat them.
 */
export function useDayTasks(scope: string) {
  const [day] = useState(() => localDay(new Date()))
  const [tasks, setTasks] = useState<TaskOccurrence[] | null>(null)
  const [failed, setFailed] = useState(false)
  const marks = useListedChange((id, completed: boolean) => setTaskCompleted(scope, id, completed))
  const times = useListedChange((id, minutes: number | null) =>
    setTaskPlannedTime(scope, id, minutes),
  )
  const { listed: markListed } = marks
  const { listed: timeListed } = times
  useEffect(
    () =>
      watchDayTasks(scope, day, (next) => {
        setFailed(next === null)
        if (!next) return
        setTasks(next)
        markListed()
        timeListed()
      }),
    [scope, day, markListed, timeListed],
  )
  // The new task arrives through the live list, so the command keeps no result.
  const create = useMutation({
    mutationFn: (title: string) => createTask(scope, { title, day }),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  const complete = {
    ...marks.mutation,
    mutate: ({ id, completed }: { id: string; completed: boolean }) =>
      marks.mutation.mutate({ id, value: completed }),
  }
  const shown = useMemo(
    () =>
      tasks &&
      tasks.map((task) => {
        const mark = marks.requested.get(task.id)
        const time = times.requested.get(task.id)
        return {
          ...task,
          ...(mark ? { completed: mark.value } : {}),
          ...(time ? { plannedTime: time.value } : {}),
        }
      }),
    [tasks, marks.requested, times.requested],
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
  return { tasks: shown, failed, create, complete, saveTime, timeFailed: times.mutation.isError }
}
