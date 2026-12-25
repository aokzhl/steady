import { useId, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { OpenedTask, type Occurrence } from '@steady/stores'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { newSubtaskNote } from '@steady/task-sync/series'
import { subtaskProgress, type SubtaskProgress } from '@steady/task-sync/subtask'
import type { TypedSubtask } from '@steady/task-sync/subtask-keeper'
import { completionLabel } from '@steady/task-sync/task-row'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Input } from '@/shared/ui/input'
import type { OpenSpace } from '../model/open-space'
import { Struck } from './task-row'

export const markNotSaved = 'Не удалось изменить отметку. Повторите попытку.'

/** Why a week was not skipped, or its skip taken back: the reason of the space, if it refused. */
export const skipNotSaved = (refusal: string | null) =>
  refusal ?? 'Не удалось изменить пропуск. Повторите попытку.'

/** What the list tells over its rows, for a window where the details take its place. */
export function MarkFailure() {
  return (
    <p role="alert" className="in-place-of-list text-sm text-destructive">
      {markNotSaved}
    </p>
  )
}

/** «Подзадачи 1/3» over what `children` show of them. */
export function SubtasksHeading({
  id,
  progress,
}: {
  id: string
  progress: SubtaskProgress | null
}) {
  const read = subtaskProgress(progress)
  return (
    <div className="note-heading">
      <h3 id={id}>Подзадачи</h3>
      {read && (
        <span className="subtask-count">
          <span aria-hidden>{read.short}</span>
          <span className="sr-only">{read.label}</span>
        </span>
      )}
    </div>
  )
}

type NewSubtaskProps = {
  typed: Pick<TypedSubtask, 'text' | 'problem'>
  onChange: (text: string) => void
  /** Adds what is typed, by Enter or ＋; the field keeps the focus for the next one. */
  onAdd: () => void
  /** The user went from the field to another place of the window. */
  onLeave?: () => void
  readOnly?: boolean
}

/** «Добавить подзадачу»: a field that Enter empties for the next one. */
export function NewSubtask({ typed, onChange, onAdd, onLeave, readOnly = false }: NewSubtaskProps) {
  const id = useId()
  const field = useRef<HTMLInputElement>(null)
  return (
    <div
      onBlur={(event) => {
        // Going to another app is not leaving the field, and ＋ adds by itself.
        if (!document.hasFocus() || event.currentTarget.contains(event.relatedTarget)) return
        onLeave?.()
      }}
    >
      <div className="new-subtask">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Добавить подзадачу"
          disabled={readOnly}
          onClick={() => {
            onAdd()
            field.current?.focus()
          }}
        >
          <Plus />
        </Button>
        <Input
          ref={field}
          aria-label="Новая подзадача"
          placeholder="Добавить подзадачу"
          autoComplete="off"
          className="h-8 border-transparent px-1 text-sm shadow-none dark:bg-transparent"
          readOnly={readOnly}
          aria-invalid={typed.problem ? true : undefined}
          aria-describedby={typed.problem ? id : undefined}
          value={typed.text}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') {
              // It must not send the form of a new task.
              event.preventDefault()
              onAdd()
            }
            if (event.key === 'Escape' && typed.text !== '' && !readOnly) {
              event.preventDefault()
              onChange('')
            }
          }}
        />
      </div>
      {typed.problem && (
        <p id={id} role="alert" className="text-sm text-destructive">
          {typed.problem}
        </p>
      )}
    </div>
  )
}

type SubtasksSectionProps = {
  space: OpenSpace
  task: OpenedTask
  /** The current local day. */
  today: string
  /** Opens the details of a subtask as they are opened now. */
  openTask: RefObject<(task: OpenedTask) => void>
  /**
   * Why the task takes no changes, as while it is deleted. What was typed meanwhile stays to be
   * copied, and can be added once the task takes changes again. Null while it does.
   */
  blocked: string | null
  /** Whether Focus refused the creation of the task, so it would refuse a subtask too. */
  refused: boolean
  /** What was typed for a task that takes no changes was given up, with the focus on its button. */
  onGiveUp: () => void
}

/** «Подзадачи» in the details of a task: each is marked and opened by itself, and new ones added. */
export const SubtasksSection = observer(function SubtasksSection({
  space,
  task,
  today,
  openTask,
  blocked,
  refused,
  onGiveUp,
}: SubtasksSectionProps) {
  const id = useId()
  const { taskId, occurrence, subtasks } = task
  const { typed } = space.subtasks
  const read = () => typed.state(taskId)
  const entered = useSyncExternalStore(typed.subscribe, read, read)
  const takesMore = blocked === null && !refused
  const hasTyped = entered.text.trim() !== ''
  /** A day of a series that is over takes no new ones, the next days do. */
  const elsewhere = takesMore ? newSubtaskNote(occurrence, today) : null
  if (!takesMore && !hasTyped && subtasks.length === 0) return null
  return (
    <section aria-labelledby={id} className="detail-section">
      <SubtasksHeading id={id} progress={task.progress} />
      {subtasks.length > 0 && (
        <ul>
          {subtasks.map((subtask) => (
            <DetailsSubtask
              key={subtask.id}
              space={space}
              subtask={subtask}
              isBlocked={blocked !== null}
              openTask={openTask}
            />
          ))}
        </ul>
      )}
      {(takesMore || hasTyped) && (
        <NewSubtask
          typed={{
            text: entered.text,
            problem: (hasTyped && blocked) || entered.problem,
          }}
          readOnly={!takesMore}
          onChange={(text) => {
            space.details.hold()
            typed.change(taskId, text)
          }}
          onAdd={() => void typed.add(taskId)}
          onLeave={() => takesMore && void typed.add(taskId)}
        />
      )}
      {elsewhere && <p className="detail-note">{elsewhere}</p>}
      {!takesMore && hasTyped && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="justify-self-start"
          onClick={() => {
            typed.change(taskId, '')
            onGiveUp()
          }}
        >
          Не добавлять
        </Button>
      )}
    </section>
  )
})

/** A subtask with its checkbox, which opens its own details. */
const DetailsSubtask = observer(function DetailsSubtask({
  space,
  subtask,
  isBlocked,
  openTask,
}: Pick<SubtasksSectionProps, 'space' | 'openTask'> & { subtask: Occurrence; isBlocked: boolean }) {
  const id = useId()
  const { completed, delivery } = subtask
  const { title } = subtask.task
  /** Whether it was marked here, so that its title is struck through in sight. */
  const [isMarked, setIsMarked] = useState(false)
  const note = deliveryNote(delivery)
  return (
    <li className="subtask">
      <Checkbox
        aria-label={completionLabel(title)}
        checked={completed}
        disabled={isBlocked || awaitsChoice(delivery)}
        onCheckedChange={(checked) => {
          setIsMarked(true)
          void subtask.setCompleted(checked === true)
        }}
      />
      <button
        type="button"
        aria-label={'Открыть подзадачу ' + title}
        aria-describedby={note ? id : undefined}
        onClick={() => openTask.current(new OpenedTask({ occurrence: subtask }))}
      >
        <span className={completed ? 'text-muted-foreground' : ''}>
          <Struck done={completed} own={isMarked}>
            {title}
          </Struck>
        </span>
        <ChevronRight aria-hidden />
      </button>
      {note && (
        <small id={id} className="detail-note">
          {note}
        </small>
      )}
      {space.details.isFailed('completed', subtask.id) && <MarkFailure />}
    </li>
  )
})
