import type {
  FirstLoad,
  ListContext,
  ListFilter,
  TaskListCounts,
  TaskListItem,
  TaskOccurrence,
} from '@steady/task-sync'
import { quickAddProject } from '@steady/task-sync/task-list'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { command, reopenTasks, tasksFor, watchSpace } from '@/modules/task-space'
import { useShownAgain } from '@/shared/lib/shown-again'
import { restoreTask } from './task-note'

/** What the file of an owner holds as a whole. */
export type TaskStorage = {
  /** Whether it has no task at all. */
  empty: boolean
  /** Whether the tasks of an account have reached it; the guest has none to wait for. */
  firstLoad: FirstLoad
}

/**
 * The file of `owner`: what it holds, live, null until it is read, and whether it cannot be.
 * `reopen` opens it anew, then runs `restore` and starts the watches; they report a file that
 * still cannot be opened.
 */
export function useStorage(owner: string) {
  const [empty, setEmpty] = useState<boolean | null>(null)
  const [firstLoad, setFirstLoad] = useState<FirstLoad | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [opening, setOpening] = useState(0)
  useEffect(
    () =>
      watchSpace(
        owner,
        (space, onError) => {
          const stops = [
            space.watchEmpty((next) => {
              setEmpty(next)
              setUnreadable(false)
            }, onError),
            space.watchFirstLoad(setFirstLoad, onError),
          ]
          return () => stops.forEach((stop) => stop())
        },
        () => setUnreadable(true),
      ),
    [owner, opening],
  )
  const reopen = useMutation({
    mutationFn: async (restore: () => Promise<void>) => {
      await reopenTasks(owner).catch((error: unknown) => console.error('Steady tasks', error))
      await restore()
    },
    onSettled: () => setOpening((openings) => openings + 1),
    ...command,
  })
  const storage: TaskStorage | null =
    empty === null || firstLoad === null ? null : { empty, firstLoad }
  return { storage, unreadable, opening, reopen }
}

/**
 * The items of `list` under `filter` for the local day `today` in the space of `owner`, the guest's or an
 * account's, live from its local file; each `opening` of the file is watched anew.
 */
export function useTaskList(
  owner: string,
  { list, filter }: { list: ListContext; filter: ListFilter },
  today: string,
  opening: number,
) {
  // After midnight, or under another filter, the items stay those they were read for until the new
  // ones arrive.
  const [read, setRead] = useState<{
    items: TaskListItem[]
    day: string
    filter: ListFilter
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const { stale, renew } = useShownAgain()
  useEffect(
    () =>
      watchSpace(
        owner,
        (space, onError) =>
          space.watchList(
            list,
            today,
            (items) => {
              setRead({ items, day: today, filter })
              renew()
              setFailed(false)
            },
            onError,
            filter,
          ),
        () => setFailed(true),
      ),
    [owner, list, filter, today, opening, renew],
  )
  return {
    items: read?.items ?? null,
    /** The day and the filter the items are of. */
    day: read?.day ?? today,
    filter: read?.filter ?? filter,
    /** The items may have changed while the list was hidden, see `useShownAgain`. */
    stale,
    failed,
  }
}

/**
 * The marks and the restorations of the tasks on a screen in the space of `owner`. A failed command
 * keeps what the user entered, so the user can repeat it.
 */
export function useTaskCommands(owner: string) {
  const complete = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      tasksFor(owner).setCompleted(id, completed),
    ...command,
  })
  /** Skips a week of a repeating task, or takes the skip back. */
  const skip = useMutation({
    mutationFn: ({ id, skipped }: { id: string; skipped: boolean }) =>
      tasksFor(owner).setSkipped(id, skipped),
    ...command,
  })
  /** Brings a deleted task back by its `taskId`. */
  const restore = useMutation({
    mutationFn: (taskId: string) => restoreTask(owner, taskId),
    ...command,
  })
  return { complete, skip, restore }
}

export type TaskCommands = ReturnType<typeof useTaskCommands>

/**
 * The open tasks of each list for the local day `today`, live; null until they are read. Each
 * `opening` of the file is watched anew.
 */
export function useTaskCounts(owner: string | null, today: string, opening: number) {
  const [counts, setCounts] = useState<TaskListCounts | null>(null)
  useEffect(() => {
    if (owner === null) return
    return watchSpace(
      owner,
      (space, onError) => space.watchCounts(today, setCounts, onError),
      () => setCounts(null),
    )
  }, [owner, today, opening])
  return counts
}

/** Where «＋» of a screen puts a new task: as in `list`, on `day`. */
export type NewTaskPlace = { list: ListContext; day: string | null }

/**
 * Creates a task on the day and in the project of `place` with the chosen labels in the space of
 * `owner`. `onCreated` hears of it even if the form was closed while the task was being written.
 */
export function useCreateTask(
  owner: string,
  { list, day }: NewTaskPlace,
  onCreated: (task: TaskOccurrence) => void,
) {
  return useMutation({
    mutationFn: ({ title, labels }: { title: string; labels: readonly string[] }) =>
      tasksFor(owner).createTask({ title, day, project: quickAddProject(list), labels }),
    onSuccess: onCreated,
    ...command,
  })
}
