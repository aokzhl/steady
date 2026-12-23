import { useId, useState } from 'react'
import { Timer } from 'lucide-react'
import { effectivePlan } from '@steady/task-sync/pomodoro'
import { refusalOf } from '@steady/task-sync/task-refusal'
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
  /** What a change of them begins on; none for a task that is not created yet. */
  revision?: number | undefined
  /**
   * Gives it settings of its own, or the inherited ones again with null, over the ones of `basedOn`; the
   * result is why they were not saved, null once they are.
   */
  onChange: (plan: PomodoroPlan | null, basedOn: number | undefined) => Promise<string | null>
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
  revision,
  onChange,
}: PlanSectionProps) {
  const id = useId()
  /** The settings as the user opened them: another device may change them meanwhile. */
  const [editing, setEditing] = useState<{
    plan: PomodoroPlan
    basedOn: number | undefined
  } | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const change = async (next: PomodoroPlan | null) => setFailure(await onChange(next, revision))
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
            onClick={() => setEditing({ plan, basedOn: revision })}
          >
            Изменить…
          </Button>
        )}
      </div>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
      {editing && (
        <PlanDialog
          plan={editing.plan}
          title={title}
          onSave={(next) => onChange(next, editing.basedOn)}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  )
}

/**
 * Saves the settings of a task over the ones of `basedOn`; the result is why they were not saved, null once
 * they are.
 */
export const savePlan = (
  scope: string,
  task: string,
  plan: PomodoroPlan | null,
  basedOn: number | undefined,
): Promise<string | null> =>
  setPomodoroPlan(scope, task, plan, basedOn).then(
    () => null,
    (error) => refusalOf(error) ?? notSaved,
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
      revision={task.revision}
      onChange={(plan, basedOn) => {
        onEdit()
        return savePlan(scope, task.task, plan, basedOn)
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
  /** The settings as they were read first: another device may change them while the dialog is open. */
  const [opened, setOpened] = useState<{ plan: PomodoroPlan; basedOn: number } | null>(null)
  if (!opened && task && settings)
    setOpened({ plan: effectivePlan(task, settings.plan), basedOn: task.revision })
  if (!opened) return null
  return (
    <PlanDialog
      plan={opened.plan}
      title={of.title}
      launch
      onSave={(plan, remember) => onStart({ plan, remember, basedOn: opened.basedOn })}
      onClose={onClose}
      returnFocus={returnFocus}
    />
  )
}
