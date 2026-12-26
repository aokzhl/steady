import { useId, useState } from 'react'
import { Timer } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { FocusStore, SpaceStore } from '@steady/stores'
import { effectivePlan } from '@steady/task-sync/pomodoro'
import { planLabel } from '@steady/task-sync/time-session'
import type { PomodoroLaunch, PomodoroPlan } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Segments } from '@/shared/ui/segments'
import { planOf, useTaskPlan } from '../model/task-plan'
import { PlanDialog } from './plan-dialog'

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
export const PlanSection = ({
  heading = 'Инструменты',
  plan,
  inherited,
  ofParent = false,
  title,
  disabled = false,
  revision,
  onChange,
}: PlanSectionProps) => {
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

type OfTask = {
  occurrence: string
  title: string
}

/** «Инструменты» of the task of the details; nothing until they are read. */
export const TaskPlanSection = observer(function TaskPlanSection({
  stores: { tasks, focus },
  occurrence,
  title,
  onEdit,
}: OfTask & {
  stores: Pick<SpaceStore, 'tasks' | 'focus'>
  /** The user begins to change it. */
  onEdit: () => void
}) {
  const { details } = tasks
  const { settings } = focus
  const own = tasks.occurrence(occurrence)
  if (!own || details?.id !== occurrence || !settings) return null
  const { pomodoroPlan, parentPlan, revision, locked } = planOf(details)
  const { task, parent } = own
  return (
    <PlanSection
      // Another task has a dialog and a failure of its own.
      key={task.id}
      plan={pomodoroPlan}
      inherited={parentPlan ?? settings.plan}
      ofParent={parent !== null}
      title={title}
      disabled={locked}
      revision={revision}
      onChange={(plan, basedOn) => {
        onEdit()
        return focus.saveTaskPlan(task.id, plan, basedOn)
      }}
    />
  )
})

/**
 * «Настроить помодоро…» of a task: the settings its next pomodoro would go by, to start one with others for
 * this run or for good.
 */
export const PomodoroLauncher = observer(function PomodoroLauncher({
  focus,
  onStart,
  onClose,
  returnFocus,
  title,
  occurrence,
  ...space
}: OfTask & {
  focus: FocusStore
  scope: string
  /** A new opening of the space reads them anew. */
  opening: number
  onStart: (launch: PomodoroLaunch) => Promise<string | null>
  onClose: () => void
  returnFocus: () => HTMLElement | null
}) {
  const task = useTaskPlan(space, occurrence)
  const { settings } = focus
  /** The settings as they were read first: another device may change them while the dialog is open. */
  const [opened, setOpened] = useState<{ plan: PomodoroPlan; basedOn: number } | null>(null)
  if (!opened && task && settings)
    setOpened({ plan: effectivePlan(task, settings.plan), basedOn: task.revision })
  if (!opened) return null
  return (
    <PlanDialog
      plan={opened.plan}
      title={title}
      launch
      onSave={(plan, remember) => onStart({ plan, remember, basedOn: opened.basedOn })}
      onClose={onClose}
      returnFocus={returnFocus}
    />
  )
})
