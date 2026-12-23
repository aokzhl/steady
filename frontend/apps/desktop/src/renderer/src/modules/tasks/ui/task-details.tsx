import { useEffect, useRef, useState, type Ref } from 'react'
import { CalendarDays, Check, Folder, Hash, LayoutGrid, RotateCcw, Trash2 } from 'lucide-react'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { projectLabel } from '@steady/task-sync/project'
import { isArchived, isDeleted } from '@steady/task-sync/task-list'
import { scheduleChipLabel } from '@steady/task-sync/task-row'
import { LabelPicker, type Labels } from '@/modules/labels'
import { ProjectDot, ProjectPicker } from '@/modules/projects'
import type { TaskDetails as Details, TaskListItem, TaskProject } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import type { TaskFields } from '../model/selected-task'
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
const projectNotSaved = 'Не удалось сохранить проект. Повторите попытку.'
const labelsNotSaved = 'Не удалось сохранить метки. Повторите попытку.'
const taskDeleted = 'Задача удалена на другом устройстве.'
const projectArchived = 'Проект задачи в архиве. Восстановите его, чтобы сохранить.'
const priorityNotSaved = 'Не удалось сохранить приоритет. Повторите попытку.'

/** A command on the whole task, and whether it failed the last time. */
type DetailsCommand<Result> = { run: () => Result; failed: boolean }

type TaskDetailsProps = {
  task: TaskListItem
  /** The current local day, which the planned day reads relative to. */
  today: string
  /** What shows and changes each of its fields. */
  fields: TaskFields
  /** The projects the task can go to. */
  projects: readonly TaskProject[]
  /** The labels it can get. */
  labels: Pick<Labels, 'offered' | 'create'>
  /** Whether the user works in the details; below 1080 px they show only then. */
  open: boolean
  /** Each new request moves the focus to the schedule chip once. */
  focusRequest: number
  /** Whether the chip takes the focus for a request, which it takes only once. */
  takeFocus: (request: number) => boolean
  setCompleted: (completed: boolean) => void
  /** Moves the task to «Удалённые». */
  remove: DetailsCommand<void>
  /** Removes a task whose creation Focus refused from this Mac; true once it is gone. */
  discard: DetailsCommand<Promise<boolean>>
  /** Brings the deleted task back; its details stay with it. */
  restore: DetailsCommand<void>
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
  const { schedule, priority, project, labels, note, completed, deleted } = deliveries
  const others = [schedule, priority, project, labels, note, completed, deleted].map(deliveryNote)
  return {
    title,
    others: [...new Set(others)].filter((note) => note !== null && note !== title),
  }
}

/**
 * The inspector of the selected task, guest or account: always docked beside the list in a wide
 * window, in place of the list below 1080 px while open. Every change is saved at once. A deleted
 * task can only be read and restored, one of an archived project only read (Q6 (#136)), and removed from this Mac if Focus refused it.
 */
export function TaskDetails({
  task,
  today,
  fields,
  projects,
  labels,
  open,
  focusRequest,
  takeFocus,
  setCompleted,
  remove,
  discard,
  restore,
  onEnter,
  onExit,
  onLeave,
}: TaskDetailsProps) {
  const { title, completed } = task
  const { deliveries, schedule, priority, hold } = fields
  const [scheduling, setScheduling] = useState(false)
  const deleted = isDeleted(task)
  const archived = !deleted && isArchived(task)
  const blocked = deleted ? taskDeleted : archived ? projectArchived : null
  const chip = useRef<HTMLButtonElement>(null)
  const restoreButton = useRef<HTMLButtonElement>(null)
  const readOnlyFields = useRef<HTMLElement>(null)
  useEffect(() => {
    if (takeFocus(focusRequest))
      (chip.current ?? restoreButton.current ?? readOnlyFields.current)?.focus()
  }, [focusRequest, takeFocus])
  // The button of a restored task gives way to its fields, and the focus on it goes to them. In an
  // archived project they can only be read.
  const restoring = useRef(false)
  useEffect(() => {
    if (deleted || !restoring.current) return
    restoring.current = false
    ;(chip.current ?? readOnlyFields.current)?.focus()
  }, [deleted])
  const notes = deliveryNotes(deliveries)
  /** Focus refused its creation, so it can only be removed from this Mac, also from the archive. */
  const discardable = deliveries !== null && awaitsChoice(deliveries.deleted)
  const discardTask = (
    <DiscardTask discard={discard.run} failure={discard.failed ? notDeleted : null} />
  )
  const scheduleError = schedule.failed && (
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
        <p className="meta-line project-caption">
          <ProjectDot project={task.project} />
          {task.project?.name ?? 'Входящие'}
        </p>
        <TitleField
          title={title}
          revision={fields.title.revision}
          blocked={blocked}
          locked={deliveries !== null && awaitsChoice(deliveries.title)}
          note={notes.title}
          save={fields.title.save}
          onEdit={fields.title.onEdit}
        />
        {blocked === null && (
          <div className="detail-chips">
            <SchedulePicker
              chipRef={chip}
              schedule={{ day: task.scheduledOn, plannedTime: task.plannedTime }}
              revision={schedule.revision}
              today={today}
              open={scheduling}
              onOpenChange={(open) => {
                if (open) hold()
                setScheduling(open)
              }}
              onSave={schedule.save}
              error={scheduling && scheduleError}
            />
            <PriorityPicker
              value={task.priority}
              onChange={(chosen) => void priority.save(chosen)}
              disabled={deliveries !== null && awaitsChoice(deliveries.priority)}
            />
          </div>
        )}
        {blocked === null && (
          <ProjectPicker
            value={task.project}
            offered={projects}
            onChange={(chosen) => void fields.project.save(chosen)}
            disabled={deliveries !== null && awaitsChoice(deliveries.project)}
          />
        )}
        {archived && task.project && (
          <ReadOnlyFields ref={readOnlyFields} task={task} project={task.project} today={today} />
        )}
        {notes.others.map((note) => (
          <p key={note} className="detail-note">
            {note}
          </p>
        ))}
        {open && !scheduling && scheduleError}
        {priority.failed && (
          <p role="alert" className="text-sm text-destructive">
            {priorityNotSaved}
          </p>
        )}
        {fields.project.failed && (
          <p role="alert" className="text-sm text-destructive">
            {projectNotSaved}
          </p>
        )}
        {fields.labels.failed && (
          <p role="alert" className="text-sm text-destructive">
            {labelsNotSaved}
          </p>
        )}
        {(deleted ? restore : remove).failed && (
          <p role="alert" className="text-sm text-destructive">
            {deleted ? notRestored : notDeleted}
          </p>
        )}
        <TaskNote
          notes={fields.note.notes}
          task={task.taskId}
          stored={fields.note.stored}
          onEdit={hold}
          blocked={blocked}
          readOnly={blocked !== null || (deliveries !== null && awaitsChoice(deliveries.note))}
        />
        {blocked === null && (
          <LabelPicker
            value={task.labels}
            labels={labels}
            onChange={(label, given) => void fields.labels.save(label, given)}
            onOpenChange={(open) => open && hold()}
            disabled={deliveries !== null && awaitsChoice(deliveries.labels)}
          />
        )}
      </div>
      {deleted ? (
        <div className="detail-actions">
          <Button
            ref={restoreButton}
            size="sm"
            type="button"
            onClick={() => {
              restoring.current = true
              restore.run()
            }}
          >
            <RotateCcw /> Восстановить
          </Button>
        </div>
      ) : archived ? (
        discardable && <div className="detail-actions">{discardTask}</div>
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
          {discardable ? (
            discardTask
          ) : (
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              className="ml-auto text-muted-foreground hover:text-destructive"
              aria-label="Удалить задачу"
              title="Удалить задачу"
              onClick={remove.run}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      )}
    </Inspector>
  )
}

/** What a task of an archived project shows in place of its fields; it takes the focus for them. */
function ReadOnlyFields({
  ref,
  task,
  project,
  today,
}: {
  ref: Ref<HTMLElement>
  task: TaskListItem
  project: TaskProject
  today: string
}) {
  return (
    <section ref={ref} tabIndex={-1} aria-label="Только просмотр" className="read-only-fields">
      <div>
        <span>
          <CalendarDays aria-hidden /> Расписание
        </span>
        <strong>{scheduleChipLabel(task.plannedTime, { day: task.scheduledOn, today })}</strong>
      </div>
      <div>
        <span>
          <Folder aria-hidden /> Проект
        </span>
        <strong>
          <ProjectDot project={project} />
          {projectLabel(project)}
        </strong>
      </div>
      {task.labels.length > 0 && (
        <div>
          <span>
            <Hash aria-hidden /> Метки
          </span>
          <strong>{task.labels.map(({ name }) => name).join(', ')}</strong>
        </div>
      )}
      <p>Восстановите проект, чтобы изменить задачу.</p>
    </section>
  )
}
