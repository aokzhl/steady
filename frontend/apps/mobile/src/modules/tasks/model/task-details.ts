import type { TaskDetails, TaskPriority, TaskSchedule } from '@steady/task-sync'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { command, tasksFor, watchSpace } from '@/modules/task-space'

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
    mutationFn: ({ value, basedOn }: { value: TaskSchedule; basedOn: number | undefined }) =>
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
  const remove = useMutation({
    mutationFn: () => tasksFor(owner).deleteTask(taskId),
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
    /** Tells whether the local file holds the day and the time, chosen over `basedOn`. */
    saveSchedule: (value: TaskSchedule, basedOn: number | undefined) =>
      written(schedule.mutateAsync({ value, basedOn })),
    priority,
    /** Moves the task to a project by its id, or to «Без проекта» with null. */
    project,
    /** Moves the task to «Удалённые». */
    remove,
    /** Removes a task whose creation Focus refused from this device for good. */
    discard,
  }
}

const written = (write: Promise<unknown>) =>
  write.then(
    () => true,
    () => false,
  )
