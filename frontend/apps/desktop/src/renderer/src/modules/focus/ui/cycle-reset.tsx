import { useMutation } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { cycleResetLabel } from '@steady/task-sync/time-session'
import { resetCycle, type PomodoroPlan } from '@/shared/api'
import { Button } from '@/shared/ui/button'

type CycleResetProps = {
  scope: string
  cycle: number
  plan: PomodoroPlan
  onProblem: (problem: string) => void
}

/** «Сбросить цикл: N из 4»: the full pomodoros towards the long break, over all sessions. */
export function CycleReset({ scope, cycle, plan, onProblem }: CycleResetProps) {
  const reset = useMutation({
    mutationFn: () => resetCycle(scope),
    onError: () => onProblem('Не удалось сбросить цикл. Повторите попытку.'),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  const none = cycle === 0
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="cycle-reset"
      // It keeps the focus once there is nothing to reset.
      aria-disabled={none || undefined}
      onClick={() => {
        if (!none && !reset.isPending) reset.mutate()
      }}
    >
      <RotateCcw /> {cycleResetLabel(cycle, plan)}
    </Button>
  )
}
