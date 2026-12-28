import type { FocusStore } from '@steady/stores'
import type { PomodoroSettings } from '@/shared/api'
import { CycleReset } from './cycle-reset'
import { PlanDialog } from './plan-dialog'

type GeneralPlanDialogProps = {
  focus: FocusStore
  settings: PomodoroSettings
  onProblem: (problem: string) => void
  onClose: () => void
}

/** «Параметры помодоро» of the space itself, with its count towards the long break. */
export const GeneralPlanDialog = ({
  focus,
  settings,
  onProblem,
  onClose,
}: GeneralPlanDialogProps) => {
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
          <CycleReset focus={focus} {...settings} onProblem={onProblem} />
        </div>
      }
      onSave={(chosen) => focus.savePlan(chosen)}
      onClose={onClose}
    />
  )
}
