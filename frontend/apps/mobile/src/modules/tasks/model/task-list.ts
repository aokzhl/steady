import type {
  FirstLoad,
  ListContext,
  TaskListCounts,
  TaskListItem,
  TaskOccurrence,
} from '@steady/task-sync'
import { quickAddDay, quickAddProject } from '@steady/task-sync/task-list'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { reopenTasks, tasksFor } from '../service/task-spaces'
import { command, watchSpace } from './space-access'
import { restoreTask } from './task-note'

/** How long after a restored row left the next one may be under the same finger, in ms. */
export const rowsMove = 500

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
 * The items of `list` for the local day `today` in the space of `owner`, the guest's or an
 * account's, live from its local file; each `opening` of the file is watched anew. A failed
 * command keeps what the user entered, so the user can repeat it.
 */
export function useTaskList(owner: string, list: ListContext, today: string, opening: number) {
  // After midnight the items stay those of the day they were read for until the new ones arrive.
  const [read, setRead] = useState<{ items: TaskListItem[]; day: string } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(
    () =>
      watchSpace(
        owner,
        (space, onError) =>
          space.watchList(
            list,
            today,
            (items) => {
              setRead({ items, day: today })
              setFailed(false)
            },
            onError,
          ),
        () => setFailed(true),
      ),
    [owner, list, today, opening],
  )
  const complete = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      tasksFor(owner).setCompleted(id, completed),
    ...command,
  })
  /** Brings a deleted task back by its `taskId`. */
  const restore = useMutation({
    mutationFn: (taskId: string) => restoreTask(owner, taskId),
    ...command,
  })
  return { items: read?.items ?? null, day: read?.day ?? today, failed, complete, restore }
}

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

/**
 * Creates a task with the day and the project of `list` in the space of `owner`. `onCreated` hears of
 * it even if the form was closed while the task was being written.
 */
export function useCreateTask(
  owner: string,
  list: ListContext,
  today: string,
  onCreated: (task: TaskOccurrence) => void,
) {
  return useMutation({
    mutationFn: (title: string) =>
      tasksFor(owner).createTask({
        title,
        day: quickAddDay(list, today),
        project: quickAddProject(list),
      }),
    onSuccess: onCreated,
    ...command,
  })
}
