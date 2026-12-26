import { useEffect, useState } from 'react'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { watchTask, type PomodoroPlan, type TaskDetails } from '@/shared/api'

/** The pomodoro settings of a task, by an occurrence of it, for a change of them. */
export type TaskPlan = {
  pomodoroPlan: PomodoroPlan | null
  /** The ones of the task a subtask belongs to. */
  parentPlan: PomodoroPlan | null
  /** What a change of them begins on. */
  revision: number
  /** Focus did not accept its creation, so nothing of it can be changed. */
  locked: boolean
}

export const planOf = ({
  pomodoroPlan,
  parentPlan,
  revisions,
  deliveries,
}: Pick<TaskDetails, 'pomodoroPlan' | 'parentPlan' | 'revisions' | 'deliveries'>): TaskPlan => ({
  ...{ pomodoroPlan, parentPlan, revision: revisions.pomodoroPlan },
  locked: awaitsChoice(deliveries.pomodoro_plan),
})

/**
 * The settings of the task a pomodoro is about to start for, live; null without one and until they are read.
 * It is not the task of the details, whose settings come with the space.
 */
export function useTaskPlan(
  { scope, opening }: { scope: string; opening: number },
  occurrence: string | null,
): (TaskPlan & { task: string }) | null {
  const [read, setRead] = useState<{
    occurrence: string
    plan: ReturnType<typeof useTaskPlan>
  } | null>(null)
  useEffect(() => {
    if (occurrence === null) return
    return watchTask(scope, occurrence, (details) =>
      setRead({
        occurrence,
        plan: details && { ...planOf(details), task: details.taskId },
      }),
    )
  }, [scope, opening, occurrence])
  return read !== null && read.occurrence === occurrence ? read.plan : null
}
