import { useId, useState } from 'react'
import { ChevronRight, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { LabelsStore } from '@steady/stores'
import { draftChildProblem, newChildProblem } from '@steady/task-sync/task-draft'
import { normalNote, noteProblem } from '@steady/task-sync/task-note'
import { titleProblem } from '@steady/task-sync/task-title'
import { LabelPicker } from '@/modules/labels'
import { PlanSection } from '@/modules/focus'
import type { DraftChild, PomodoroPlan } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { NoteField } from '@/modules/task-note'
import { NewSubtask, SubtasksHeading } from '../../commons/ui/new-subtask'

type DraftSubtasksProps = {
  subtasks: readonly DraftChild[]
  /**
   * Changes them as they are by then: a label that is being created arrives while the user types on.
   */
  onChange: (change: (subtasks: readonly DraftChild[]) => DraftChild[]) => void
  /** The title being typed for the next one. */
  typed: string
  onType: (text: string) => void
  /** Makes what is typed one more subtask. */
  onAdd: () => void
  labels: LabelsStore
  /** The pomodoro settings they go by without their own; null until they are read. */
  plan: PomodoroPlan | null
  /** While the task is being created. */
  readOnly: boolean
}

/**
 * «Подзадачи» of a task that is not created yet. A subtask opens its title, labels and note under
 * it; it is marked only once it exists, so its square is not a checkbox yet.
 */
export const DraftSubtasks = observer(function DraftSubtasks({
  subtasks,
  onChange,
  typed,
  onType,
  onAdd,
  labels,
  plan,
  readOnly,
}: DraftSubtasksProps) {
  const id = useId()
  const [opened, setOpened] = useState<string | null>(null)
  const problem = newChildProblem(typed)
  const change = (key: string, changed: (subtask: DraftChild) => Partial<DraftChild>) =>
    onChange((all) => all.map((one) => (one.id === key ? { ...one, ...changed(one) } : one)))
  return (
    <section aria-labelledby={id} className="detail-section">
      <SubtasksHeading
        id={id}
        progress={subtasks.length > 0 ? { done: 0, total: subtasks.length } : null}
      />
      {subtasks.length > 0 && (
        <ul>
          {subtasks.map((subtask) => {
            const { id: key, title } = subtask
            const wrong = titleProblem(title)
            const open = opened === key
            return (
              <li key={key} className="subtask">
                <span aria-hidden className="subtask-square" />
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpened(open ? null : key)}
                >
                  <span>{title || 'Без названия'}</span>
                  <ChevronRight aria-hidden />
                </button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="text-muted-foreground"
                  aria-label={'Убрать подзадачу ' + title}
                  disabled={readOnly}
                  onClick={() => onChange((all) => all.filter((other) => other.id !== key))}
                >
                  <X />
                </Button>
                {!open && draftChildProblem(subtask) && (
                  <p role="alert" className="text-sm text-destructive">
                    {draftChildProblem(subtask)}
                  </p>
                )}
                {open && (
                  <div role="group" aria-label={'Подзадача ' + title} className="subtask-fields">
                    <Input
                      aria-label="Название подзадачи"
                      autoComplete="off"
                      readOnly={readOnly}
                      aria-invalid={wrong ? true : undefined}
                      aria-describedby={wrong ? id + key : undefined}
                      value={title}
                      onChange={({ target }) => change(key, () => ({ title: target.value }))}
                      // Enter must not send the form of the task.
                      onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
                    />
                    {wrong && (
                      <p id={id + key} role="alert" className="text-sm text-destructive">
                        {wrong}
                      </p>
                    )}
                    <LabelPicker
                      heading="Метки подзадачи"
                      value={(labels.all ?? []).filter((label) =>
                        subtask.labels.includes(label.id),
                      )}
                      labels={labels}
                      disabled={readOnly}
                      onChange={(label, given) =>
                        change(key, (one) => {
                          const others = one.labels.filter((other) => other !== label.id)
                          return { labels: given ? [...others, label.id] : others }
                        })
                      }
                    />
                    <NoteField
                      heading="Заметка подзадачи"
                      note={subtask.note ?? ''}
                      // The note of the task tells whether the draft is saved.
                      status={null}
                      problem={noteProblem(subtask.note)}
                      readOnly={readOnly}
                      onChange={(note) => change(key, () => ({ note: normalNote(note) }))}
                    />
                    {plan && (
                      <PlanSection
                        heading="Инструменты подзадачи"
                        plan={subtask.pomodoroPlan ?? null}
                        inherited={plan}
                        ofParent
                        title={title}
                        disabled={readOnly}
                        onChange={async (pomodoroPlan) => {
                          change(key, () => ({ pomodoroPlan }))
                          return null
                        }}
                      />
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <NewSubtask
        typed={{ text: typed, problem }}
        readOnly={readOnly}
        onChange={onType}
        onAdd={onAdd}
      />
    </section>
  )
})
