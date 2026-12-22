import { useEffect, useRef, useState } from 'react'
import { Check, LayoutGrid, RotateCcw, Trash2 } from 'lucide-react'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { isDeleted } from '@steady/task-sync/task-list'
import type { TaskDetails as Details, TaskListItem, TaskPriority, TaskSchedule } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import type { Notes } from '../model/notes'
import type { TitleEdit } from '../model/title-edit'
import { DiscardTask } from './discard-task'
import { Inspector } from './inspector'
import { TaskNote } from './note-field'
import { PriorityPicker } from './priority-picker'
import { SchedulePicker } from './schedule-picker'
import { TimeToolsMenu } from './time-tools-menu'
import { TitleField } from './title-field'

const notSaved = 'Не удалось сохранить задачу. Повторите попытку.'
const notDeleted = 'Не удалось удалить задачу. Повторите попытку.'
export const notRestored = 'Не удалось восстановить задачу. Повторите попытку.'
const priorityNotSaved = 'Не удалось сохранить приоритет. Повторите попытку.'

type TaskDetailsProps = {
  task: TaskListItem
  /** The current local day, which the planned day reads relative to. */
  today: string
  /** The delivery of each field; null until it is known. */
  deliveries: Details['deliveries'] | null
  /** The revision of the title of `task`; undefined until it is known. */
  titleRevision: number | undefined
  /** Whether the user works in the details; below 1080 px they show only then. */
  open: boolean
  /** Each new request moves the focus to the schedule chip once. */
  focusRequest: number
  /** Whether the chip takes the focus for a request, which it takes only once. */
  takeFocus: (request: number) => boolean
  saveTitle: (title: string, basedOn: number | undefined) => Promise<boolean>
  /** Tells about an edit of the title that is not saved yet, null once there is none. */
  onTitleEdit: (edit: TitleEdit | null) => void
  notes: Notes
  /** The user began to change the schedule or the note, so the details stay whatever the list shows. */
  hold: () => void
  /** The note of `task` with its revision; null until it is known. */
  storedNote: { note: string | null; revision: number } | null
  savePriority: (priority: TaskPriority | null) => void
  priorityFailed: boolean
  /** The revision of the schedule of `task`; undefined until it is known. */
  scheduleRevision: number | undefined
  saveSchedule: (schedule: TaskSchedule, basedOn: number | undefined) => Promise<boolean>
  /** The schedule was not saved: it tells in «Расписание» while that is open, else here once open. */
  scheduleFailed: boolean
  setCompleted: (completed: boolean) => void
  /** Moves the task to «Удалённые». */
  remove: () => void
  removeFailed: boolean
  /** Removes a task whose creation Focus refused from this Mac; true once it is gone. */
  discard: () => Promise<boolean>
  discardFailed: boolean
  /** Brings the deleted task back; its details stay with it. */
  restore: () => void
  restoreFailed: boolean
  /** The focus entered the details, by the row or directly. */
  onEnter: () => void
  /** The focus went elsewhere without leaving the details. */
  onExit: () => void
  /** Escape or «Назад»: the focus goes back to the row. */
  onLeave: () => void
}

/**
 * The inspector without a task: it keeps its place in a wide window, and with `choose`, in an
 * empty list, says what it is for.
 */
export function NoDetails({ choose = false }: { choose?: boolean }) {
  return (
    <Inspector label="Детали задачи" caption="Детали">
      {choose && (
        <div className="empty-state">
          <LayoutGrid aria-hidden />
          <h2>Выберите задачу</h2>
        </div>
      )}
    </Inspector>
  )
}

/** What to tell about the delivery of each field: one that all of them share is told once. */
function deliveryNotes(deliveries: Details['deliveries'] | null) {
  if (!deliveries) return { title: null, others: [] }
  const title = deliveryNote(deliveries.title)
  const { schedule, priority, note, completed, deleted } = deliveries
  const others = [schedule, priority, note, completed, deleted].map(deliveryNote)
  return {
    title,
    others: [...new Set(others)].filter((note) => note !== null && note !== title),
  }
}

/**
 * The inspector of the selected task, guest or account: always docked beside the list in a wide
 * window, in place of the list below 1080 px while open. Every change is saved at once. A deleted
 * task can only be read and restored.
 */
export function TaskDetails({
  task,
  today,
  deliveries,
  titleRevision,
  open,
  focusRequest,
  takeFocus,
  saveTitle,
  onTitleEdit,
  notes: taskNotes,
  hold,
  storedNote,
  savePriority,
  priorityFailed,
  scheduleRevision,
  saveSchedule,
  scheduleFailed,
  setCompleted,
  remove,
  removeFailed,
  discard,
  discardFailed,
  restore,
  restoreFailed,
  onEnter,
  onExit,
  onLeave,
}: TaskDetailsProps) {
  const { title, completed } = task
  const [scheduling, setScheduling] = useState(false)
  const deleted = isDeleted(task)
  const chip = useRef<HTMLButtonElement>(null)
  const restoreButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (takeFocus(focusRequest)) (chip.current ?? restoreButton.current)?.focus()
  }, [focusRequest, takeFocus])
  // The button of a restored task gives way to its fields, and the focus on it goes to them.
  const restoring = useRef(false)
  useEffect(() => {
    if (deleted || !restoring.current) return
    restoring.current = false
    chip.current?.focus()
  }, [deleted])
  const notes = deliveryNotes(deliveries)
  const scheduleError = scheduleFailed && (
    <p role="alert" className="text-sm text-destructive">
      {notSaved}
    </p>
  )
  return (
    <Inspector
      label="Детали задачи"
      caption="Детали"
      open={open}
      onLeave={onLeave}
      onFocus={onEnter}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onExit()
      }}
    >
      <div className="task-details">
        <h2 className="sr-only">{title}</h2>
        <TitleField
          title={title}
          revision={titleRevision}
          deleted={deleted}
          locked={deliveries !== null && awaitsChoice(deliveries.title)}
          note={notes.title}
          save={saveTitle}
          onEdit={onTitleEdit}
        />
        {!deleted && (
          <div className="detail-chips">
            <SchedulePicker
              chipRef={chip}
              schedule={{ day: task.scheduledOn, plannedTime: task.plannedTime }}
              revision={scheduleRevision}
              today={today}
              open={scheduling}
              onOpenChange={(open) => {
                if (open) hold()
                setScheduling(open)
              }}
              onSave={saveSchedule}
              error={scheduling && scheduleError}
            />
            <PriorityPicker
              value={task.priority}
              onChange={savePriority}
              disabled={deliveries !== null && awaitsChoice(deliveries.priority)}
            />
          </div>
        )}
        {notes.others.map((note) => (
          <p key={note} className="detail-note">
            {note}
          </p>
        ))}
        {open && !scheduling && scheduleError}
        {priorityFailed && (
          <p role="alert" className="text-sm text-destructive">
            {priorityNotSaved}
          </p>
        )}
        {(deleted ? restoreFailed : removeFailed) && (
          <p role="alert" className="text-sm text-destructive">
            {deleted ? notRestored : notDeleted}
          </p>
        )}
        <TaskNote
          notes={taskNotes}
          task={task.taskId}
          stored={storedNote}
          onEdit={hold}
          deleted={deleted}
          readOnly={deleted || (deliveries !== null && awaitsChoice(deliveries.note))}
        />
      </div>
      {deleted ? (
        <div className="detail-actions">
          <Button
            ref={restoreButton}
            size="sm"
            type="button"
            onClick={() => {
              restoring.current = true
              restore()
            }}
          >
            <RotateCcw /> Восстановить
          </Button>
        </div>
      ) : (
        <div className="detail-actions">
          <TimeToolsMenu title={title} variant="details" />
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={awaitsChoice(task.delivery)}
            onClick={() => setCompleted(!completed)}
          >
            {completed ? (
              <>
                Выполнено <Check />
              </>
            ) : (
              <>
                <Check /> Выполнить
              </>
            )}
          </Button>
          {deliveries !== null && awaitsChoice(deliveries.deleted) ? (
            <DiscardTask discard={discard} failure={discardFailed ? notDeleted : null} />
          ) : (
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              className="ml-auto text-muted-foreground hover:text-destructive"
              aria-label="Удалить задачу"
              title="Удалить задачу"
              onClick={remove}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      )}
    </Inspector>
  )
}
