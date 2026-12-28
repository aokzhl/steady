import type { PomodoroPlan } from '@steady/task-sync'
import { effectivePlan } from '@steady/task-sync/pomodoro'
import { useEffect, useState } from 'react'
import { watchSpace } from '@/modules/task-space'

/** The pomodoro settings of a task, by `taskId`, with the revision of its own ones. */
export type TaskPlan = {
  taskId: string
  title: string
  pomodoroPlan: PomodoroPlan | null
  parentPlan: PomodoroPlan | null
  revision: number
}

/**
 * The plan of the task of an occurrence, live: undefined without one and until it is read, null once the task
 * is gone. `failed` tells that it cannot be read.
 */
export function useTaskPlan(owner: string | null, occurrence: string | null, opening: number) {
  const [read, setRead] = useState<{ of: string; plan: TaskPlan | null } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  // The same task chosen again may have other settings by now.
  const [chosen, setChosen] = useState(occurrence)
  if (chosen !== occurrence) {
    setChosen(occurrence)
    setRead(null)
    setFailure(null)
  }
  useEffect(() => {
    if (owner === null || occurrence === null) return
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchTask(
          occurrence,
          (task) => {
            setFailure(null)
            setRead({
              of: occurrence,
              plan: task && {
                taskId: task.taskId,
                title: task.title,
                pomodoroPlan: task.pomodoroPlan,
                parentPlan: task.parentPlan,
                revision: task.revisions.pomodoroPlan,
              },
            })
          },
          onError,
        ),
      () => setFailure(occurrence),
    )
  }, [owner, occurrence, opening])
  return {
    task: read !== null && read.of === occurrence ? read.plan : undefined,
    failed: failure !== null && failure === occurrence,
  }
}

/**
 * What the next pomodoro goes by: of a task, or without one the `general` plan; null while that one is needed
 * and not read.
 */
export const planOfNext = (
  task: Pick<TaskPlan, 'pomodoroPlan' | 'parentPlan'> | null,
  general: PomodoroPlan | null,
): PomodoroPlan | null => {
  const own = task && (task.pomodoroPlan ?? task.parentPlan)
  return general && task ? effectivePlan(task, general) : (own ?? general)
}

/** For a sheet that closes with what is done: fails with `problem`, the words of the store. */
export function assertDone(problem: string | null) {
  if (problem !== null) throw new Error(problem)
}
