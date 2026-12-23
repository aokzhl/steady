import { useId, useState } from 'react'
import { Timer } from 'lucide-react'
import { effectivePlan } from '@steady/task-sync/pomodoro'
import { planLabel } from '@steady/task-sync/time-session'
import { setPomodoroPlan, type PomodoroLaunch, type PomodoroPlan } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Segments } from '@/shared/ui/segments'
import { usePomodoroSettings } from '../model/focus-day'
import { useTaskPlan } from '../model/task-plan'
import { PlanDialog } from './plan-dialog'

const notSaved = 'Не удалось сохранить параметры помодоро. Повторите попытку.'

type PlanSectionProps = {
  heading?: string
  /** The settings of its own; null while it goes by the inherited ones. */
  plan: PomodoroPlan | null
  /** The ones of its parent or the general ones. */
  inherited: PomodoroPlan
  /** Whether it is a subtask, which goes by its parent. */
  ofParent?: boolean
  title: string
  disabled?: boolean
  /** Gives it settings of its own, or the inherited ones again with null; true once they are saved. */
  onChange: (plan: PomodoroPlan | null) => Promise<boolean>
}

/**
 * «Инструменты» of a task: whether its pomodoros go by settings of its own, and which ones. Its own begin as
 * the inherited ones were.
 */
export function PlanSection({
  heading = 'Инструменты',
  plan,
  inherited,
  ofParent = false,
  title,
  disabled = false,
  onChange,
}: PlanSectionProps) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const [failed, setFailed] = useState(false)
  const change = async (next: PomodoroPlan | null) => setFailed(!(await onChange(next)))
  return (
    <section aria-labelledby={id} className="detail-section tools-section">
      <h3 id={id}>{heading}</h3>
      <div className="tools-row">
        <span>
          <Timer aria-hidden /> Помодоро
        </span>
        <Segments
          label="Параметры помодоро"
          options={[
            { value: 'inherited', name: ofParent ? 'Как у родителя' : 'Общие' },
            { value: 'own', name: 'Свои' },
          ]}
          value={plan ? 'own' : 'inherited'}
          disabled={disabled}
          onChange={(chosen) => void change(chosen === 'own' ? inherited : null)}
        />
      </div>
      <div className="tools-plan">
        <span>
          {!plan && (ofParent ? 'Как у родителя: ' : 'Как в общих: ')}
          {planLabel(plan ?? inherited)}
        </span>
        {plan && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={() => setEditing(true)}
          >
            Изменить…
          </Button>
        )}
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {notSaved}
        </p>
      )}
      {editing && plan && (
        <PlanDialog
          plan={plan}
          title={title}
          onSave={async (next) => ((await onChange(next)) ? null : notSaved)}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  )
}

/** Saves the settings of a task; the result is why they were not saved, null once they are. */
export const savePlan = (
  scope: string,
  { task, revision }: { task: string; revision: number },
  plan: PomodoroPlan | null,
): Promise<string | null> =>
  setPomodoroPlan(scope, task, plan, revision).then(
    () => null,
    () => notSaved,
  )

type OfTask = {
  scope: string
  /** A new opening of the space reads them anew. */
  opening: number
  occurrence: string
  title: string
}

/** «Инструменты» of the task of an occurrence, live; nothing until they are read. */
export function TaskPlanSection({
  onEdit,
  ...of
}: OfTask & {
  /** The user begins to change it. */
  onEdit: () => void
}) {
  const { scope, occurrence, title } = of
  const task = useTaskPlan(of, occurrence)
  const settings = usePomodoroSettings(of)
  if (!task || !settings) return null
  return (
    <PlanSection
      // Another task has a dialog and a failure of its own.
      key={task.task}
      plan={task.pomodoroPlan}
      inherited={task.parentPlan ?? settings.plan}
      ofParent={task.isChild}
      title={title}
      disabled={task.locked}
      onChange={async (plan) => {
        onEdit()
        return (await savePlan(scope, task, plan)) === null
      }}
    />
  )
}

/**
 * «Настроить помодоро…» of a task: the settings its next pomodoro would go by, to start one with others for
 * this run or for good.
 */
export function PomodoroLauncher({
  onStart,
  onClose,
  returnFocus,
  ...of
}: OfTask & {
  onStart: (launch: PomodoroLaunch) => Promise<string | null>
  onClose: () => void
  returnFocus: () => HTMLElement | null
}) {
  const task = useTaskPlan(of, of.occurrence)
  const settings = usePomodoroSettings(of)
  if (!task || !settings) return null
  return (
    <PlanDialog
      plan={effectivePlan(task, settings.plan)}
      title={of.title}
      launch
      onSave={(plan, remember) => onStart({ plan, remember })}
      onClose={onClose}
      returnFocus={returnFocus}
    />
  )
}
