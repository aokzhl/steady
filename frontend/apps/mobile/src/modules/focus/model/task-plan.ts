import type { PomodoroPlan } from '@steady/task-sync'
import { effectivePlan } from '@steady/task-sync/pomodoro'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { command, tasksFor, watchSpace } from '@/modules/task-space'

/** The pomodoro settings of a task, by `taskId`, with the revision of its own ones. */
export type TaskPlan = {
  taskId: string
  title: string
  pomodoroPlan: PomodoroPlan | null
  parentPlan: PomodoroPlan | null
  revision: number
}

/** The plan of the task of an occurrence, live; null without one, once it is gone and until it is read. */
export function useTaskPlan(owner: string | null, occurrence: string | null, opening: number) {
  const [read, setRead] = useState<{ of: string; plan: TaskPlan | null } | null>(null)
  useEffect(() => {
    if (owner === null || occurrence === null) return
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchTask(
          occurrence,
          (task) =>
            setRead({
              of: occurrence,
              plan: task && {
                taskId: task.taskId,
                title: task.title,
                pomodoroPlan: task.pomodoroPlan,
                parentPlan: task.parentPlan,
                revision: task.revisions.pomodoroPlan,
              },
            }),
          onError,
        ),
      () => {},
    )
  }, [owner, occurrence, opening])
  return read !== null && read.of === occurrence ? read.plan : null
}

/** What the next pomodoro goes by: of a task, or without one the `general` plan. */
export const planOfNext = (task: TaskPlan | null, general: PomodoroPlan): PomodoroPlan =>
  task ? effectivePlan(task, general) : general

/**
 * Saves a plan for the next pomodoros: the one of a task over its `revision`, or without a task the general
 * one of this phone.
 */
export function useSavePlan(owner: string | null) {
  return useMutation({
    mutationFn: async ({
      task,
      plan,
    }: {
      task: { taskId: string; revision: number } | null
      plan: PomodoroPlan
    }) => {
      const space = tasksFor(owner ?? '')
      return task
        ? space.setPomodoroPlan(task.taskId, plan, task.revision)
        : space.savePomodoroPlan(plan)
    },
    ...command,
  })
}
