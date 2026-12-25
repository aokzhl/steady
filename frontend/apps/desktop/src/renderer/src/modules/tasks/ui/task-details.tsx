import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { ChevronRight, RotateCcw } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { OpenedTask } from '@steady/stores'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { restoreProblem } from '@steady/task-sync/subtask'
import { seriesPlaceLabel } from '@steady/task-sync/task-row'
import { FocusHistory, TaskPlanSection } from '@/modules/focus'
import { ProjectDot } from '@/modules/projects'
import type { TaskListItem } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import type { OpenSpace } from '../model/open-space'
import { DetailsActions } from './details-actions'
import {
  DetailsLabels,
  DetailsNote,
  DetailsSchedule,
  DetailsTitle,
  DetailsProject,
  ReadOnlyFields,
} from './details-fields'
import { DeliveryNotes, DetailsProblems } from './details-problems'
import { Inspector } from './inspector'
import { SubtasksSection } from './subtasks'

const taskDeleted = 'Задача удалена на другом устройстве.'
const projectArchived = 'Проект задачи в архиве. Восстановите его, чтобы сохранить.'

type TaskDetailsProps = {
  space: OpenSpace
  task: OpenedTask
  /** The current local day, which the planned day reads relative to. */
  today: string
  /** Whether the user works in the details; below 1080 px they show only then. */
  open: boolean
  /** Each new request moves the focus to the schedule chip once. */
  focusRequest: number
  /** Whether the chip takes the focus for a request, which it takes only once. */
  takeFocus: (request: number) => boolean
  /** Opens the details of a subtask as they are opened now. */
  openTask: RefObject<(task: OpenedTask | TaskListItem) => void>
  /** Opens the task a subtask belongs to; null for any other. */
  openParent: (() => void) | null
  /** Moves the task to «Удалённые». */
  onRemove: () => void
  /** Removes a task whose creation Focus refused from this Mac; true once it is gone. */
  onDiscard: () => Promise<boolean>
  /** The focus entered the details, by the row or directly. */
  onEnter: () => void
  /** The focus went elsewhere without leaving the details. */
  onExit: () => void
  /** Escape, × or «Назад»: the focus goes back to the row. */
  onLeave: () => void
}

/** The inspector while the tasks of another list are read: it keeps its place, and nothing of the last task. */
export const ReadingDetails = ({ onLeave }: { onLeave: () => void }) => (
  <Inspector label="Детали задачи" caption="Детали" onLeave={onLeave} />
)

/**
 * The inspector of the selected task, guest or account: beside the list in a wide window until the
 * user closes it, in place of the list below 1080 px while open. Every change is saved at once. A deleted
 * task can only be read and restored, one of an archived project only read (Q6 (#136)), and removed from this Mac if Focus refused it.
 * Each field follows its own values: a change of one does not draw the other ones.
 */
export const TaskDetails = observer(function TaskDetails({
  space,
  task,
  today,
  open,
  focusRequest,
  takeFocus,
  openTask,
  openParent,
  onRemove,
  onDiscard,
  onEnter,
  onExit,
  onLeave,
}: TaskDetailsProps) {
  const { occurrence } = task
  const { deliveries } = space.details
  const isDeleted = occurrence.deletedAt !== null
  const isArchived = !isDeleted && (occurrence.task.project?.archived ?? false)
  const { parent } = occurrence
  /** Why a deleted subtask does not come back by itself. */
  const notAlone = isDeleted ? restoreProblem(occurrence) : null
  const blocked = isDeleted ? (notAlone ?? taskDeleted) : isArchived ? projectArchived : null
  /** Focus refused its creation, so it can only be removed from this Mac, also from the archive. */
  const isDiscardable = deliveries !== null && awaitsChoice(deliveries.deleted)
  const [scheduling, setScheduling] = useState(false)
  const skipNote = useId()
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
    if (isDeleted || !restoring.current) return
    restoring.current = false
    ;(chip.current ?? readOnlyFields.current)?.focus()
  }, [isDeleted])
  const field = { space, task }
  const note = <DetailsNote key="note" {...field} blocked={blocked} />
  const labels = blocked === null && <DetailsLabels key="labels" {...field} />
  const tools = blocked === null && <DetailsTools key="tools" {...field} />
  return (
    <Inspector
      label={parent ? 'Детали подзадачи' : 'Детали задачи'}
      caption="Детали"
      open={open}
      onLeave={onLeave}
      onFocus={onEnter}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onExit()
      }}
    >
      <div className="task-details">
        <DetailsCaption task={task} today={today} openParent={openParent} />
        <DetailsTitle {...field} blocked={blocked} />
        {blocked === null && !parent && (
          <>
            <DetailsSchedule
              {...field}
              today={today}
              scheduling={scheduling}
              onScheduling={setScheduling}
              chip={chip}
            />
            <DetailsProject {...field} />
          </>
        )}
        {(parent || isArchived) && (
          <ReadOnlyFields
            ref={readOnlyFields}
            occurrence={occurrence}
            today={today}
            isChanged={blocked === null}
            isArchived={isArchived}
          />
        )}
        <DeliveryNotes space={space} />
        <DetailsProblems
          {...field}
          open={open}
          scheduling={scheduling}
          blocked={blocked}
          skipNote={skipNote}
        />
        {!parent && (
          <SubtasksSection
            {...field}
            today={today}
            openTask={openTask}
            blocked={blocked}
            refused={isDiscardable}
            onGiveUp={() =>
              (restoreButton.current ?? readOnlyFields.current ?? chip.current)?.focus()
            }
          />
        )}
        {/* A subtask has its note last, as in the design. */}
        {parent ? [labels, tools, note] : [note, labels, tools]}
        <DetailsHistory {...field} />
      </div>
      {notAlone !== null ? (
        <div className="detail-actions">
          <p className="detail-note">{notAlone}</p>
        </div>
      ) : isDeleted ? (
        <div className="detail-actions">
          <Button
            ref={restoreButton}
            size="sm"
            type="button"
            onClick={() => {
              restoring.current = true
              void space.commands.restore.run(task)
            }}
          >
            <RotateCcw /> Восстановить
          </Button>
        </div>
      ) : (
        (!isArchived || isDiscardable) && (
          <DetailsActions
            {...field}
            isArchived={isArchived}
            isDiscardable={isDiscardable}
            skipNote={skipNote}
            onRemove={onRemove}
            onDiscard={onDiscard}
          />
        )
      )}
    </Inspector>
  )
})

type OfTask = { space: OpenSpace; task: OpenedTask }

/** The path of a subtask, or the project of a task with what of its rule it is. */
const DetailsCaption = observer(function DetailsCaption({
  task: { occurrence },
  today,
  openParent,
}: Pick<OfTask, 'task'> & Pick<TaskDetailsProps, 'today' | 'openParent'>) {
  const { parent, series, task } = occurrence
  return (
    <>
      <h2 className="sr-only">{task.title}</h2>
      {parent ? (
        <nav aria-label="Путь подзадачи" className="subtask-path">
          <ProjectDot project={task.project} />
          <button type="button" onClick={() => openParent?.()}>
            {parent.title}
          </button>
          <ChevronRight aria-hidden />
          <span aria-current="page">{task.title}</span>
        </nav>
      ) : (
        <p className="meta-line project-caption">
          <ProjectDot project={task.project} />
          {task.project?.name ?? 'Входящие'}
          {/* What of the rule it is, wherever it was moved to: the chip has the planned day. */}
          {series && <span>· {seriesPlaceLabel(occurrence, today)}</span>}
        </p>
      )}
    </>
  )
})

/** «Инструменты»: the pomodoro settings of the task. */
const DetailsTools = observer(function DetailsTools({ space, task: { occurrence } }: OfTask) {
  return (
    <TaskPlanSection
      scope={space.scope}
      occurrence={occurrence.id}
      title={occurrence.task.title}
      opening={space.opening}
      onEdit={space.details.hold}
    />
  )
})

/** What the time tools counted for the task. */
const DetailsHistory = observer(function DetailsHistory({ space, task }: OfTask) {
  return <FocusHistory scope={space.scope} task={task.taskId} opening={space.opening} />
})
