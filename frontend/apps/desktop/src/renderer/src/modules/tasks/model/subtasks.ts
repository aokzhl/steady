import { useEffect, useState } from 'react'
import { createSubtaskKeeper, type SubtaskKeeper } from '@steady/task-sync/subtask-keeper'
import { addChild, type TaskOccurrence } from '@/shared/api'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'

/**
 * The subtasks the user adds in the details, and the titles they type for them, which stay here
 * until they are added, also after the details closed. While one is not added, quitting and changing
 * the account ask first.
 */
export function createSubtasks(
  add: (task: string, title: string) => Promise<TaskOccurrence>,
  hold = holdUnsavedInput,
) {
  /** The subtasks added in this window by the id of their task. */
  const added = new Map<string, string[]>()
  const typed: SubtaskKeeper = createSubtaskKeeper({
    async add(task, title) {
      const { taskId } = await add(task, title)
      added.set(task, [...(added.get(task) ?? []), taskId])
    },
    hold,
  })
  return {
    typed,
    /**
     * The ids of a task and of its subtasks, also of the ones added since `task` was read: what a
     * command on the whole task takes.
     */
    familyOf: ({ taskId, children = [] }: Pick<TaskOccurrence, 'taskId' | 'children'>) => [
      ...new Set([taskId, ...children.map((child) => child.taskId), ...(added.get(taskId) ?? [])]),
    ],
  }
}

export type Subtasks = ReturnType<typeof createSubtasks>

/** The subtasks of the space of `scope`. */
export function useSubtasks(scope: string): Subtasks {
  const [subtasks] = useState(() => createSubtasks((task, title) => addChild(scope, task, title)))
  useEffect(() => subtasks.typed.end, [subtasks])
  return subtasks
}
