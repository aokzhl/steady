import { Fragment, useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import {
  CalendarDays,
  Check,
  ChevronRight,
  Folder,
  Hash,
  LayoutGrid,
  Repeat2,
  RotateCcw,
  SkipForward,
  Trash2,
  Undo2,
} from 'lucide-react'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { projectLabel } from '@steady/task-sync/project'
import { isOfWeek, repeatName, repeatOf } from '@steady/task-sync/series'
import { restoreProblem } from '@steady/task-sync/subtask'
import { isArchived, isDeleted } from '@steady/task-sync/task-list'
import { scheduleChipLabel, seriesPlaceLabel } from '@steady/task-sync/task-row'
import { LabelPicker, type Labels } from '@/modules/labels'
import { ProjectDot, ProjectPicker } from '@/modules/projects'
import type { TaskDetails as Details, TaskLabel, TaskListItem, TaskProject } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import type { TaskFields } from '../model/selected-task'
import { DiscardTask } from './discard-task'
import { Inspector } from './inspector'
import { TaskNote } from './note-field'
import { PriorityPicker } from './priority-picker'
import { SchedulePicker } from './schedule-picker'
import { MarkFailure, SubtasksSection } from './subtasks'
import { TimeToolsMenu } from './time-tools-menu'
import { TitleField } from './title-field'

export const notDeleted = 'Не удалось удалить задачу. Повторите попытку.'
export const notRestored = 'Не удалось восстановить задачу. Повторите попытку.'
const projectNotSaved = 'Не удалось сохранить проект. Повторите попытку.'
const labelsNotSaved = 'Не удалось сохранить метки. Повторите попытку.'
const taskDeleted = 'Задача удалена на другом устройстве.'
const projectArchived = 'Проект задачи в архиве. Восстановите его, чтобы сохранить.'
const priorityNotSaved = 'Не удалось сохранить приоритет. Повторите попытку.'

/** A command on the whole task, and why it failed the last time; null after it was done. */
type DetailsCommand<Result> = { run: () => Result; failure: string | null }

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
  /** Whether a wide window shows × for `onLeave`, as beside the calendar. */
  closable?: boolean
  /** Each new request moves the focus to the schedule chip once. */
  focusRequest: number
  /** Whether the chip takes the focus for a request, which it takes only once. */
  takeFocus: (request: number) => boolean
  setCompleted: (completed: boolean) => void
  /** Skips an occurrence of a week, or takes the skip back. */
  setSkipped: (skipped: boolean) => void
  /** Why the week is not skipped now; null while it can be. A skip can always be taken back. */
  skipProblem: string | null
  /** Opens the details of a subtask of the task. */
  openSubtask: (subtask: TaskListItem) => void
  /** Opens the task a subtask belongs to; null for any other. */
  openParent: (() => void) | null
  /** The occurrence whose mark was not saved the last time; null after a saved one. */
  markFailed: string | null
  /** Why the week was not skipped, or its skip taken back, the last time; null after a saved one. */
  skipFailure: string | null
  /** Moves the task to «Удалённые». */
  remove: DetailsCommand<void>
  /** Removes a task whose creation Focus refused from this Mac; true once it is gone. */
  discard: DetailsCommand<Promise<boolean>>
  /** Brings the deleted task back; its details stay with it. */
  restore: DetailsCommand<void>
  /** «Инструменты»: the pomodoro settings of the task. */
  tools: ReactNode
  /** What the time tools counted for the task. */
  history: ReactNode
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
  const { title: _title, ...fields } = deliveries
  const others = Object.values(fields).map(deliveryNote)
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
  closable = false,
  focusRequest,
  takeFocus,
  setCompleted,
  setSkipped,
  skipProblem: ofSession,
  openSubtask,
  openParent,
  markFailed,
  skipFailure,
  remove,
  discard,
  restore,
  tools,
  history,
  onEnter,
  onExit,
  onLeave,
}: TaskDetailsProps) {
  const { title, completed, skipped } = task
  const ofWeek = isOfWeek(task)
  // A week skipped on another device meanwhile can still be brought back.
  const skipProblem = skipped ? null : ofSession
  const skipNote = useId()
  const { deliveries, schedule, priority, hold } = fields
  const [scheduling, setScheduling] = useState(false)
  const deleted = isDeleted(task)
  const archived = !deleted && isArchived(task)
  const { parent } = task
  /** Why a deleted subtask does not come back by itself. */
  const notAlone = deleted ? restoreProblem(task) : null
  const blocked = deleted ? (notAlone ?? taskDeleted) : archived ? projectArchived : null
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
  const discardTask = <DiscardTask discard={discard.run} failure={discard.failure} />
  const scheduleError = schedule.failure !== null && (
    <p role="alert" className="text-sm text-destructive">
      {schedule.failure}
    </p>
  )
  const noteField = (
    <TaskNote
      key="note"
      notes={fields.note.notes}
      task={task.taskId}
      stored={fields.note.stored}
      onEdit={hold}
      blocked={blocked}
      readOnly={blocked !== null || (deliveries !== null && awaitsChoice(deliveries.note))}
    />
  )
  const labelsField = blocked === null && (
    <LabelPicker
      key="labels"
      value={task.labels}
      labels={labels}
      onChange={(label, given) => void fields.labels.save(label, given)}
      onOpenChange={(open) => open && hold()}
      disabled={deliveries !== null && awaitsChoice(deliveries.labels)}
    />
  )
  const toolsField = blocked === null && <Fragment key="tools">{tools}</Fragment>
  return (
    <Inspector
      label={parent ? 'Детали подзадачи' : 'Детали задачи'}
      caption="Детали"
      open={open}
      onLeave={onLeave}
      closable={closable}
      onFocus={onEnter}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onExit()
      }}
    >
      <div className="task-details">
        <h2 className="sr-only">{title}</h2>
        {parent ? (
          <nav aria-label="Путь подзадачи" className="subtask-path">
            <ProjectDot project={task.project} />
            <button type="button" onClick={() => openParent?.()}>
              {parent.title}
            </button>
            <ChevronRight aria-hidden />
            <span aria-current="page">{title}</span>
          </nav>
        ) : (
          <p className="meta-line project-caption">
            <ProjectDot project={task.project} />
            {task.project?.name ?? 'Входящие'}
            {/* What of the rule it is, wherever it was moved to: the chip has the planned day. */}
            {task.series && <span>· {seriesPlaceLabel(task, today)}</span>}
          </p>
        )}
        <TitleField
          label={parent ? 'Название подзадачи' : 'Название задачи'}
          title={title}
          revision={fields.title.revision}
          blocked={blocked}
          locked={deliveries !== null && awaitsChoice(deliveries.title)}
          note={notes.title}
          save={fields.title.save}
          onEdit={fields.title.onEdit}
        />
        {blocked === null && !parent && (
          <div className="detail-chips">
            <SchedulePicker
              chipRef={chip}
              schedule={{
                day: task.scheduledOn,
                plannedTime: task.plannedTime,
                repeat: repeatOf(task),
              }}
              series={task.series}
              ended={task.ended}
              revisions={schedule.revisions}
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
        {blocked === null && !parent && (
          <ProjectPicker
            value={task.project}
            offered={projects}
            onChange={(chosen) => void fields.project.save(chosen)}
            disabled={deliveries !== null && awaitsChoice(deliveries.project)}
          />
        )}
        {(parent || (archived && task.project)) && (
          <ReadOnlyFields
            ref={readOnlyFields}
            task={task}
            today={today}
            label={parent && !archived ? 'Как у родителя' : 'Только просмотр'}
            labels={blocked === null ? [] : task.labels}
            hint={
              archived
                ? 'Восстановите проект, чтобы изменить задачу.'
                : 'Проект и расписание задаёт родитель.'
            }
          />
        )}
        {notes.others.map((note) => (
          <p key={note} className="detail-note">
            {note}
          </p>
        ))}
        {open && !scheduling && scheduleError}
        {markFailed === task.id && <MarkFailure />}
        {ofWeek && !completed && skipProblem !== null && blocked === null && (
          <p id={skipNote} className="detail-note">
            Пропустить неделю нельзя: идёт её сессия. {skipProblem}
          </p>
        )}
        {skipFailure !== null && (
          <p role="alert" className="in-place-of-list text-sm text-destructive">
            {skipFailure}
          </p>
        )}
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
        {(deleted ? restore : remove).failure !== null && (
          <p role="alert" className="text-sm text-destructive">
            {(deleted ? restore : remove).failure}
          </p>
        )}
        {!parent && (
          <SubtasksSection
            task={task}
            today={today}
            typed={fields.subtasks.typed}
            setCompleted={fields.subtasks.setCompleted}
            onOpen={openSubtask}
            onEdit={hold}
            blocked={blocked}
            refused={discardable}
            markFailed={markFailed}
            onGiveUp={() =>
              (restoreButton.current ?? readOnlyFields.current ?? chip.current)?.focus()
            }
          />
        )}
        {/* A subtask has its note last, as in the design. */}
        {parent ? [labelsField, toolsField, noteField] : [noteField, labelsField, toolsField]}
        {history}
      </div>
      {notAlone !== null ? (
        <div className="detail-actions">
          <p className="detail-note">{notAlone}</p>
        </div>
      ) : deleted ? (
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
          {/* The three actions of a week fit the inspector only so. */}
          <TimeToolsMenu occurrence={task.id} title={title} variant="details" compact={ofWeek} />
          {skipped ? (
            <span className="skip-status">
              <SkipForward aria-hidden /> Пропущено
            </span>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              disabled={awaitsChoice(task.delivery)}
              // A double click is one press: another task may have come under it.
              onClick={(event) => event.detail <= 1 && setCompleted(!completed)}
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
          )}
          {/* One button, so it keeps the focus as the week is skipped and taken back. */}
          {ofWeek && !completed && (
            <Button
              key="skip"
              variant="ghost"
              size="sm"
              type="button"
              disabled={awaitsChoice(task.delivery)}
              className="aria-disabled:opacity-50"
              aria-disabled={skipProblem !== null || undefined}
              aria-describedby={skipProblem === null ? undefined : skipNote}
              title={skipProblem ?? undefined}
              onClick={(event) => {
                if (event.detail > 1 || skipProblem !== null) return
                // The next week takes its row in the lists of all days.
                hold()
                setSkipped(!skipped)
              }}
            >
              {skipped ? <Undo2 /> : <SkipForward />} {skipped ? 'Вернуть' : 'Пропустить'}
            </Button>
          )}
          {discardable ? (
            discardTask
          ) : (
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              className="ml-auto text-muted-foreground hover:text-destructive"
              aria-label={parent ? 'Удалить подзадачу' : 'Удалить задачу'}
              title={parent ? 'Удалить подзадачу' : 'Удалить задачу'}
              // A double click is one press.
              onClick={(event) => event.detail <= 1 && remove.run()}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      )}
    </Inspector>
  )
}

/**
 * What a subtask, and a task of an archived project, shows in place of the fields it does not change;
 * it takes the focus for them.
 */
function ReadOnlyFields({
  ref,
  task,
  today,
  label,
  labels,
  hint,
}: {
  ref: Ref<HTMLElement>
  task: TaskListItem
  today: string
  /** Its accessible name. */
  label: string
  /** The labels to read; the ones that can be changed show below. */
  labels: readonly TaskLabel[]
  /** Where the fields can be changed. */
  hint: string
}) {
  const { project } = task
  return (
    <section ref={ref} tabIndex={-1} aria-label={label} className="read-only-fields">
      <div>
        <span>
          <CalendarDays aria-hidden /> Расписание
        </span>
        <strong>
          {scheduleChipLabel(task.plannedTime, {
            day: task.scheduledOn,
            today,
            series: task.series,
          })}
          {task.series && (
            <>
              <Repeat2 aria-hidden />
              <span className="sr-only">{repeatName(task)}</span>
            </>
          )}
        </strong>
      </div>
      <div>
        <span>
          <Folder aria-hidden /> Проект
        </span>
        <strong>
          <ProjectDot project={project} />
          {project ? projectLabel(project) : 'Входящие'}
        </strong>
      </div>
      {labels.length > 0 && (
        <div>
          <span>
            <Hash aria-hidden /> Метки
          </span>
          <strong>{labels.map(({ name }) => name).join(', ')}</strong>
        </div>
      )}
      <p>{hint}</p>
    </section>
  )
}
