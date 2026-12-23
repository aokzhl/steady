import type {
  BasedOn,
  PomodoroPlan,
  TaskDetails,
  TaskOccurrence,
  TaskPriority,
  TaskSchedule,
} from '@steady/task-sync'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { command, tasksFor, watchSpace } from '@/modules/task-space'

const notSaved = 'Не удалось сохранить задачу. Повторите попытку.'

/**
 * One occurrence with the fields of its task in the space of `owner`, live whatever list shows it:
 * undefined until it is read, null once it is gone. Each `opening` of the file is watched anew.
 */
export function useTaskDetails(owner: string, id: string, opening: number) {
  const [details, setDetails] = useState<TaskDetails | null | undefined>(undefined)
  useEffect(
    // Until it can be read the details show what the list knows of the task.
    () =>
      watchSpace(
        owner,
        (space, onError) => space.watchTask(id, setDetails, onError),
        () => {},
      ),
    [owner, id, opening],
  )
  return details
}

/** One occurrence as it is now; null once it is gone. */
export async function readTask(owner: string, id: string) {
  let stop = () => {}
  try {
    return await new Promise<TaskDetails | null>((resolve, reject) => {
      stop = tasksFor(owner).watchTask(id, resolve, reject)
    })
  } finally {
    stop()
  }
}

/**
 * The changes of a task in its details; each shows through the live details and lists.
 * `onDeleted` and `onDiscarded` hear of it even if the details closed with the task.
 */
export function useTaskChanges(
  owner: string,
  { id, taskId }: { id: string; taskId: string },
  { onDeleted, onDiscarded }: { onDeleted: () => void; onDiscarded: () => void },
) {
  const title = useMutation({
    mutationFn: ({ value, basedOn }: { value: string; basedOn: number | undefined }) =>
      tasksFor(owner).renameTask(taskId, value, basedOn),
    ...command,
  })
  const schedule = useMutation({
    mutationFn: ({ value, basedOn }: { value: TaskSchedule; basedOn: BasedOn }) =>
      tasksFor(owner).setSchedule(id, value, basedOn),
    ...command,
  })
  const priority = useMutation({
    mutationFn: (value: TaskPriority | null) => tasksFor(owner).setPriority(taskId, value),
    ...command,
  })
  const project = useMutation({
    mutationFn: (value: string | null) => tasksFor(owner).setTaskProject(taskId, value),
    ...command,
  })
  const plan = useMutation({
    mutationFn: ({ value, basedOn }: { value: PomodoroPlan | null; basedOn: number | undefined }) =>
      tasksFor(owner).setPomodoroPlan(taskId, value, basedOn),
    ...command,
  })
  const remove = useMutation({
    mutationFn: (options: { stopSession: boolean }) => tasksFor(owner).deleteTask(taskId, options),
    onSuccess: onDeleted,
    ...command,
  })
  const discard = useMutation({
    mutationFn: () => tasksFor(owner).discardRefused(taskId),
    onSuccess: onDiscarded,
    ...command,
  })
  return {
    /** Tells whether the local file holds the title, typed over the revision `basedOn`. */
    rename: (value: string, basedOn: number | undefined) =>
      written(title.mutateAsync({ value, basedOn })),
    /**
     * Writes the day, the time and the repeat, chosen over `basedOn`: why they could not be, or null,
     * and the occurrence to go on with where a new series leaves this one out of the lists.
     */
    saveSchedule: (
      value: TaskSchedule,
      basedOn: BasedOn,
    ): Promise<{ problem: string | null; next: TaskOccurrence | null }> =>
      schedule.mutateAsync({ value, basedOn }).then(
        (next) => ({ problem: null, next }),
        (error: unknown) => ({ problem: refusalOf(error) ?? notSaved, next: null }),
      ),
    priority,
    /** Moves the task to a project by its id, or to «Без проекта» with null. */
    project,
    /** Gives the task pomodoro settings of its own, or with null none. */
    plan,
    /** Moves the task to «Удалённые»; `stopSession` if it or a subtask of it has the session. */
    remove,
    /** Removes a task whose creation Focus refused from this device for good. */
    discard,
  }
}

const written = (write: Promise<void>) =>
  write.then(
    () => true,
    () => false,
  )
