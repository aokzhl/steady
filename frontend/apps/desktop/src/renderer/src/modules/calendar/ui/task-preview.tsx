import type { ComponentProps, Ref } from 'react'
import { observer } from 'mobx-react-lite'
import { projectLabel } from '@steady/task-sync/project'
import { formatPlannedTime } from '@steady/task-sync/task-row'
import { ProjectDot } from '@/modules/projects'
import type { OpenSpace, ShownRows, TaskDesk } from '@/modules/tasks'
import type { ListedRecord } from '@/shared/api'
import { useComputed } from '@/shared/lib/computed'
import { isMovable } from '../model/drop'
import type { TaskDrag } from '../model/task-drag'

/** What every place of the calendar with previews needs of it. It stays the same while a task changes. */
export type PreviewPlace = {
  space: OpenSpace
  shown: ShownRows
  drag: TaskDrag
  /** Whether the user works in the details of the selected task. */
  inDetails: boolean
  /** The preview that takes the focus back from the details, which one of them has. */
  trigger: Ref<HTMLButtonElement>
  openTask: TaskDesk['latest']
}

type TaskPreviewProps = PreviewPlace & { row: ListedRecord } & Pick<
    ComponentProps<'button'>,
    'className'
  >

/** A task in one line of the calendar: the dot of its project, its time and its title. */
export const TaskPreview = observer(function TaskPreview({
  row,
  space,
  shown,
  drag,
  inDetails,
  trigger,
  openTask,
  className,
}: TaskPreviewProps) {
  const { id } = row
  const { tasks } = space.stores
  const { selection, notice } = space
  const isSelected = useComputed(() => selection.selectedId === id, [selection, id])
  const isBack = useComputed(() => shown.focused === id, [shown, id])
  const isMoved = useComputed(() => notice.notice?.moved === id, [notice, id])
  const isDragged = useComputed(() => drag.dragged?.id === id, [drag, id])
  const occurrence = tasks.occurrence(id)
  if (!occurrence) return null
  const { plannedTime, completed, skipped, deletedAt, task } = occurrence
  const { title, project } = task
  const time = plannedTime === null ? null : formatPlannedTime(plannedTime)
  const name =
    (time ? time + ' ' : '') +
    title +
    (completed ? ', выполнено' : skipped ? ', пропущено' : '') +
    (project ? ', ' + projectLabel(project) : '')
  return (
    <button
      ref={isBack ? trigger : null}
      type="button"
      aria-label={name}
      title={name}
      aria-current={(inDetails && isSelected) || undefined}
      data-task-id={id}
      data-done={completed || skipped || undefined}
      data-moved={isMoved || undefined}
      data-dragged={isDragged || undefined}
      className={className}
      {...(isMovable({ project, deletedAt })
        ? {
            draggable: true,
            onDragStart: (event) => drag.start(event, tasks.itemOf(row)),
            onDragEnd: drag.stop,
          }
        : {})}
      onClick={() => openTask.current(tasks.itemOf(row), true)}
    >
      <ProjectDot project={project} />
      {time && <time>{time}</time>}
      <span className={completed ? 'line-through' : undefined}>{title}</span>
    </button>
  )
})
