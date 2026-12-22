import type { TaskList, TaskListCounts, TaskListItem, TaskSpace } from '@steady/task-sync'
import { quickAddDay } from '@steady/task-sync/task-list'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { tasksFor } from '../service/task-spaces'

/** A command of the task space: its result arrives through the live list. */
const command = { retry: false, gcTime: 0, networkMode: 'always' } as const

/**
 * Watches the space of `owner` until the returned stop is called. Opening the file or the watch
 * can fail as well as reading it: `onError` hears of each.
 */
function watchSpace(
  owner: string,
  watch: (space: TaskSpace, onError: (error: unknown) => void) => () => void,
  onError: () => void,
) {
  let active = true
  let stop = () => {}
  const fail = (error: unknown) => {
    console.error('Steady tasks', error)
    if (active) onError()
  }
  void Promise.resolve()
    .then(() => {
      if (active) stop = watch(tasksFor(owner), fail)
    })
    .catch(fail)
  return () => {
    active = false
    stop()
  }
}

/**
 * The items of `list` for the local day `today` in the space of `owner`, the guest's or an
 * account's, live from its local file. A failed command keeps what the user entered, so the user
 * can repeat it.
 */
export function useTaskList(owner: string, list: TaskList, today: string) {
  const [items, setItems] = useState<TaskListItem[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(
    () =>
      watchSpace(
        owner,
        (space, onError) =>
          space.watchList(
            list,
            today,
            (next) => {
              setItems(next)
              setFailed(false)
            },
            onError,
          ),
        () => setFailed(true),
      ),
    [owner, list, today],
  )
  const complete = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      tasksFor(owner).setCompleted(id, completed),
    ...command,
  })
  const time = useMutation({
    mutationFn: ({ id, minutes }: { id: string; minutes: number | null }) =>
      tasksFor(owner).setPlannedTime(id, minutes),
    ...command,
  })
  /** Saves the planned time, null to remove it; true once the local file holds it. */
  async function saveTime(id: string, minutes: number | null) {
    try {
      await time.mutateAsync({ id, minutes })
      return true
    } catch {
      return false
    }
  }
  return { items, failed, complete, saveTime }
}

/** The open tasks of each list for the local day `today`, live; null until they are read. */
export function useTaskCounts(owner: string | null, today: string) {
  const [counts, setCounts] = useState<TaskListCounts | null>(null)
  useEffect(() => {
    if (owner === null) return
    return watchSpace(
      owner,
      (space, onError) => space.watchCounts(today, setCounts, onError),
      () => setCounts(null),
    )
  }, [owner, today])
  return counts
}

/** Creates a task with the day of `list` in the space of `owner`. */
export function useCreateTask(owner: string, list: TaskList, today: string) {
  return useMutation({
    mutationFn: (title: string) =>
      tasksFor(owner).createTask({ title, day: quickAddDay(list, today) }),
    ...command,
  })
}
