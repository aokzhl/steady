import { useMutation } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { createTask, setTaskCompleted, watchDayTasks, type TaskOccurrence } from '@/shared/api'

/** A mark the user made that the live list may not show yet. */
type Requested = ReadonlyMap<string, { completed: boolean; settled: boolean }>

function keepRequested(requested: Requested, keep: (id: string, settled: boolean) => boolean) {
  return new Map([...requested].filter(([id, { settled }]) => keep(id, settled)))
}

function localDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Account tasks for today in the open account scope, live from the account's local copy. */
export function useAccountDayTasks(scope: string) {
  const [day] = useState(() => localDay(new Date()))
  const [tasks, setTasks] = useState<TaskOccurrence[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [requested, setRequested] = useState<Requested>(new Map())
  useEffect(
    () =>
      watchDayTasks(scope, day, (next) => {
        setFailed(next === null)
        if (!next) return
        setTasks(next)
        // A list sent after the command committed already shows its mark.
        setRequested((current) => keepRequested(current, (_id, settled) => !settled))
      }),
    [scope, day],
  )
  // The new task arrives through the live list, so the command keeps no result.
  const create = useMutation({
    mutationFn: (title: string) => createTask(scope, { title, day }),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  // The mark arrives through the live list as well. Until then the checkbox keeps showing
  // the requested mark instead of flipping back; a failed command drops it and reports itself.
  const complete = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      setTaskCompleted(scope, id, completed),
    onMutate: ({ id, completed }) =>
      setRequested((current) => new Map(current).set(id, { completed, settled: false })),
    onSuccess: (_result, { id, completed }) =>
      setRequested((current) =>
        current.get(id)?.completed === completed
          ? new Map(current).set(id, { completed, settled: true })
          : current,
      ),
    onError: (_error, { id }) =>
      setRequested((current) => keepRequested(current, (other) => other !== id)),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  const shown = useMemo(
    () =>
      tasks &&
      tasks.map((task) => {
        const mark = requested.get(task.id)
        return mark ? { ...task, completed: mark.completed } : task
      }),
    [tasks, requested],
  )
  return { tasks: shown, failed, create, complete }
}
