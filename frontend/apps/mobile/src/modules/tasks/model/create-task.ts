import type { ListContext, TaskOccurrence } from '@steady/task-sync'
import { useMutation } from '@tanstack/react-query'
import { command, tasksFor } from '@/modules/task-space'

/** Where «＋» of a screen puts a new task: as in `list`, on `day`. */
export type NewTaskPlace = { list: ListContext; day: string | null }

/** What a task added with its title only gets besides it, first as the list has it. */
export type QuickTask = { day: string | null; project: string | null; labels: readonly string[] }

/**
 * Creates a task on a day, in a project and with labels in the space of `owner`. `onCreated` hears of it even if the form was closed while the task was being written.
 */
export function useCreateTask(owner: string, onCreated: (task: TaskOccurrence) => void) {
  return useMutation({
    mutationFn: (task: QuickTask & { title: string }) => tasksFor(owner).createTask(task),
    onSuccess: onCreated,
    ...command,
  })
}
