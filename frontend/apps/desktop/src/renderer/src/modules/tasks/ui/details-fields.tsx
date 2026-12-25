import type { Ref } from 'react'
import { CalendarDays, Folder, Hash, Repeat2 } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Occurrence, OpenedTask } from '@steady/stores'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { projectLabel } from '@steady/task-sync/project'
import { repeatName, repeatOf } from '@steady/task-sync/series'
import { scheduleChipLabel } from '@steady/task-sync/task-row'
import { LabelPicker } from '@/modules/labels'
import { ProjectDot, ProjectPicker } from '@/modules/projects'
import type { OpenSpace } from '../model/open-space'
import { TaskNote } from './note-field'
import { PriorityPicker } from './priority-picker'
import { SchedulePicker } from './schedule-picker'
import { TitleField } from './title-field'

// The fields of the details. Each reads its own values of the task and calls the command of the model.

type DetailsFieldProps = { space: OpenSpace; task: OpenedTask }
type BlockedFieldProps = DetailsFieldProps & {
  /** Why the task takes no changes, as while it is deleted; null while it does. */
  blocked: string | null
}

export const DetailsTitle = observer(function DetailsTitle({
  space,
  task,
  blocked,
}: BlockedFieldProps) {
  const { details, title } = space
  const { deliveries, titleRevision, saveTitle } = details
  return (
    <TitleField
      label={task.parent ? 'Название подзадачи' : 'Название задачи'}
      title={task.occurrence.task.title}
      revision={titleRevision}
      blocked={blocked}
      locked={deliveries !== null && awaitsChoice(deliveries.title)}
      note={deliveries && deliveryNote(deliveries.title)}
      save={(typed, basedOn) => saveTitle(task, typed, basedOn)}
      onEdit={title.setEdit}
    />
  )
})

/** The chips of the schedule and of the priority. */
export const DetailsSchedule = observer(function DetailsSchedule({
  space,
  task,
  today,
  scheduling,
  onScheduling,
  chip,
}: DetailsFieldProps & {
  today: string
  /** Whether «Расписание» is open. */
  scheduling: boolean
  onScheduling: (isOpen: boolean) => void
  chip: Ref<HTMLButtonElement>
}) {
  const { details } = space
  const { scheduledOn, plannedTime, series, ended } = task.occurrence
  return (
    <div className="detail-chips">
      <SchedulePicker
        chipRef={chip}
        schedule={{ day: scheduledOn, plannedTime, repeat: repeatOf({ series }) }}
        series={series}
        ended={ended}
        revisions={details.scheduleRevisions}
        today={today}
        open={scheduling}
        onOpenChange={(open) => {
          if (open) details.hold()
          onScheduling(open)
        }}
        onSave={(schedule, basedOn) => details.saveSchedule(task, schedule, basedOn)}
        error={
          scheduling &&
          details.scheduleFailure !== null && (
            <p role="alert" className="text-sm text-destructive">
              {details.scheduleFailure}
            </p>
          )
        }
      />
      <DetailsPriority space={space} task={task} />
    </div>
  )
})

const DetailsPriority = observer(function DetailsPriority({
  space: { details },
  task: { occurrence },
}: DetailsFieldProps) {
  const { task } = occurrence
  const { deliveries } = details
  return (
    <PriorityPicker
      value={task.priority}
      onChange={(priority) => void task.setPriority(priority)}
      disabled={deliveries !== null && awaitsChoice(deliveries.priority)}
    />
  )
})

export const DetailsProject = observer(function DetailsProject({ space, task }: DetailsFieldProps) {
  const { details, lists } = space
  const { deliveries } = details
  return (
    <ProjectPicker
      value={task.occurrence.task.project}
      offered={lists.projects.offered}
      onChange={(project) => void details.saveProject(task, project)}
      disabled={deliveries !== null && awaitsChoice(deliveries.project)}
    />
  )
})

export const DetailsLabels = observer(function DetailsLabels({ space, task }: DetailsFieldProps) {
  const { details, lists } = space
  const { deliveries } = details
  return (
    <LabelPicker
      value={task.occurrence.task.labels.map(({ data }) => data)}
      labels={lists.labels}
      onChange={(label, given) => void details.saveLabel(task, label, given)}
      onOpenChange={(open) => open && details.hold()}
      disabled={deliveries !== null && awaitsChoice(deliveries.labels)}
    />
  )
})

export const DetailsNote = observer(function DetailsNote({
  space,
  task,
  blocked,
}: BlockedFieldProps) {
  const { details, notes } = space
  const { deliveries, note } = details
  return (
    <TaskNote
      notes={notes}
      task={task.taskId}
      stored={note}
      onEdit={details.hold}
      blocked={blocked}
      readOnly={blocked !== null || (deliveries !== null && awaitsChoice(deliveries.note))}
    />
  )
})

type ReadOnlyFieldsProps = {
  ref: Ref<HTMLElement>
  occurrence: Occurrence
  today: string
  /** Whether the other fields of the task can be changed, as of a subtask; they show below. */
  isChanged: boolean
  isArchived: boolean
}

/**
 * What a subtask, and a task of an archived project, shows in place of the fields it does not change;
 * it takes the focus for them.
 */
export const ReadOnlyFields = observer(function ReadOnlyFields({
  ref,
  occurrence,
  today,
  isChanged,
  isArchived,
}: ReadOnlyFieldsProps) {
  const { scheduledOn, plannedTime, series, parent, task } = occurrence
  const { project } = task
  const labels = isChanged ? [] : task.labels
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={parent && !isArchived ? 'Как у родителя' : 'Только просмотр'}
      className="read-only-fields"
    >
      <div>
        <span>
          <CalendarDays aria-hidden /> Расписание
        </span>
        <strong>
          {scheduleChipLabel(plannedTime, { day: scheduledOn, today, series })}
          {series && (
            <>
              <Repeat2 aria-hidden />
              <span className="sr-only">{repeatName({ series })}</span>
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
      <p>
        {isArchived
          ? 'Восстановите проект, чтобы изменить задачу.'
          : 'Проект и расписание задаёт родитель.'}
      </p>
    </section>
  )
})
