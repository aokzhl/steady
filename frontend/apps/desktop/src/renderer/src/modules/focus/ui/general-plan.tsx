import { savePomodoroPlan, type PomodoroSettings } from '@/shared/api'

import { CycleReset } from './cycle-reset'
import { PlanDialog } from './plan-dialog'

type GeneralPlanDialogProps = {
  scope: string
  settings: PomodoroSettings
  onProblem: (problem: string) => void
  onClose: () => void
}

/** «Параметры помодоро» of the space itself, with its count towards the long break. */
export function GeneralPlanDialog({ scope, settings, onProblem, onClose }: GeneralPlanDialogProps) {
  const { plan, cycle } = settings
  return (
    <PlanDialog
      plan={plan}
      title={null}
      cycle={
        <div className="cycle-line">
          <span>
            Сейчас в цикле {Math.min(cycle, plan.longBreakAfter)} из {plan.longBreakAfter} полных
            интервалов
          </span>
          <CycleReset scope={scope} cycle={cycle} plan={plan} onProblem={onProblem} />
        </div>
      }
      onSave={(chosen) =>
        savePomodoroPlan(scope, chosen).then(
          () => null,
          () => 'Не удалось сохранить параметры помодоро. Повторите попытку.',
        )
      }
      onClose={onClose}
    />
  )
}
