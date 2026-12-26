import { RotateCcw } from 'lucide-react'
import type { FocusStore } from '@steady/stores'
import { cycleResetLabel } from '@steady/task-sync/time-session'
import type { PomodoroSettings } from '@/shared/api'
import { Button } from '@/shared/ui/button'

type CycleResetProps = PomodoroSettings & {
  focus: FocusStore
  onProblem: (problem: string) => void
}

/** «Сбросить цикл: N из 4»: the full pomodoros towards the long break, over all sessions. */
export const CycleReset = ({ focus, cycle, plan, onProblem }: CycleResetProps) => {
  const none = cycle === 0
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="cycle-reset"
      // It keeps the focus once there is nothing to reset.
      aria-disabled={none || undefined}
      onClick={async () => {
        const problem = none ? null : await focus.resetCycle()
        if (problem !== null) onProblem(problem)
      }}
    >
      <RotateCcw /> {cycleResetLabel(cycle, plan)}
    </Button>
  )
}
