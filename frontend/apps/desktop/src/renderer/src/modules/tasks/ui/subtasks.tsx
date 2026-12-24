import { useId, useRef, useState, useSyncExternalStore } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { newSubtaskNote } from '@steady/task-sync/series'
import { subtaskProgress, type SubtaskProgress } from '@steady/task-sync/subtask'
import type { TypedSubtask } from '@steady/task-sync/subtask-keeper'
import { completionLabel } from '@steady/task-sync/task-row'
import type { TaskListItem } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Input } from '@/shared/ui/input'
import type { Subtasks } from '../model/subtasks'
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
  task: TaskListItem
  /** The current local day. */
  today: string
  typed: Subtasks['typed']
  setCompleted: (subtask: string, completed: boolean) => void
  /** Opens the details of a subtask. */
  onOpen: (subtask: TaskListItem) => void
  /** The user types a title. */
  onEdit: () => void
  /**
   * Why the task takes no changes, as while it is deleted. What was typed meanwhile stays to be
   * copied, and can be added once the task takes changes again. Null while it does.
   */
  blocked: string | null
  /** Whether Focus refused the creation of the task, so it would refuse a subtask too. */
  refused: boolean
  /** The occurrence whose mark was not saved the last time; null after a saved one. */
  markFailed: string | null
  /** What was typed for a task that takes no changes was given up, with the focus on its button. */
  onGiveUp: () => void
}

/** «Подзадачи» in the details of a task: each is marked and opened by itself, and new ones added. */
export function SubtasksSection({
  task,
  today,
  typed,
  setCompleted,
  onOpen,
  onEdit,
  blocked,
  refused,
  markFailed,
  onGiveUp,
}: SubtasksSectionProps) {
  const id = useId()
  const read = () => typed.state(task.taskId)
  const entered = useSyncExternalStore(typed.subscribe, read, read)
  const takesMore = blocked === null && !refused
  const hasTyped = entered.text.trim() !== ''
  /** The ones marked here, whose titles are struck through in sight. */
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set())
  /** A day of a series that is over takes no new ones, the next days do. */
  const elsewhere = takesMore ? newSubtaskNote(task, today) : null
  if (!takesMore && !hasTyped && task.children.length === 0) return null
  return (
    <section aria-labelledby={id} className="detail-section">
      <SubtasksHeading id={id} progress={task.progress} />
      {task.children.length > 0 && (
        <ul>
          {task.children.map((child) => {
            const note = deliveryNote(child.delivery)
            return (
              <li key={child.id} className="subtask">
                <Checkbox
                  aria-label={completionLabel(child.title)}
                  checked={child.completed}
                  disabled={blocked !== null || awaitsChoice(child.delivery)}
                  onCheckedChange={(checked) => {
                    setMarked((ids) => new Set([...ids, child.id]))
                    setCompleted(child.id, checked === true)
                  }}
                />
                <button
                  type="button"
                  aria-label={'Открыть подзадачу ' + child.title}
                  aria-describedby={note ? id + child.id : undefined}
                  onClick={() => onOpen(child)}
                >
                  <span className={child.completed ? 'text-muted-foreground' : ''}>
                    <Struck done={child.completed} own={marked.has(child.id)}>
                      {child.title}
                    </Struck>
                  </span>
                  <ChevronRight aria-hidden />
                </button>
                {note && (
                  <small id={id + child.id} className="detail-note">
                    {note}
                  </small>
                )}
                {markFailed === child.id && <MarkFailure />}
              </li>
            )
          })}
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
            onEdit()
            typed.change(task.taskId, text)
          }}
          onAdd={() => void typed.add(task.taskId)}
          onLeave={() => takesMore && void typed.add(task.taskId)}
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
            typed.change(task.taskId, '')
            onGiveUp()
          }}
        >
          Не добавлять
        </Button>
      )}
    </section>
  )
}
