import { useEffect, useState } from 'react'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { watchTask, type PomodoroPlan } from '@/shared/api'

/** The pomodoro settings of a task, by an occurrence of it, for a change of them. */
export type TaskPlan = {
  task: string
  pomodoroPlan: PomodoroPlan | null
  /** The ones of the task a subtask belongs to. */
  parentPlan: PomodoroPlan | null
  isChild: boolean
  /** What a change of them begins on. */
  revision: number
  /** Focus did not accept its creation, so nothing of it can be changed. */
  locked: boolean
}

/** The settings of the task of `occurrence`, live; null without one and until they are read. */
export function useTaskPlan(
  { scope, opening }: { scope: string; opening: number },
  occurrence: string | null,
): TaskPlan | null {
  const [read, setRead] = useState<{ occurrence: string; plan: TaskPlan | null } | null>(null)
  useEffect(() => {
    if (occurrence === null) return
    return watchTask(scope, occurrence, (details) =>
      setRead({
        occurrence,
        plan: details && {
          task: details.taskId,
          pomodoroPlan: details.pomodoroPlan,
          parentPlan: details.parentPlan,
          isChild: details.parent !== null,
          revision: details.revisions.pomodoroPlan,
          locked: awaitsChoice(details.deliveries.pomodoro_plan),
        },
      }),
    )
  }, [scope, opening, occurrence])
  return read !== null && read.occurrence === occurrence ? read.plan : null
}
