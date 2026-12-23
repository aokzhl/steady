import type { ComponentProps, Ref } from 'react'
import { projectLabel } from '@steady/task-sync/project'
import { formatPlannedTime } from '@steady/task-sync/task-row'
import { ProjectDot } from '@/modules/projects'
import type { TaskListItem } from '@/shared/api'

type TaskPreviewProps = {
  item: TaskListItem
  details: { open: () => void; ref: Ref<HTMLButtonElement> }
  /** Whether its details are open. */
  selected: boolean
} & Omit<ComponentProps<'button'>, 'ref'>

/** A task in one line of the calendar: the dot of its project, its time and its title. */
export function TaskPreview({ item, details, selected, className, ...button }: TaskPreviewProps) {
  const { title, plannedTime, completed, skipped, project } = item
  const time = plannedTime === null ? null : formatPlannedTime(plannedTime)
  const name =
    (time ? time + ' ' : '') +
    title +
    (completed ? ', выполнено' : skipped ? ', пропущено' : '') +
    (project ? ', ' + projectLabel(project) : '')
  return (
    <button
      {...button}
      ref={details.ref}
      type="button"
      aria-label={name}
      title={name}
      aria-current={selected || undefined}
      data-task-id={item.id}
      data-done={completed || skipped || undefined}
      className={className}
      onClick={details.open}
    >
      <ProjectDot project={project} />
      {time && <time>{time}</time>}
      <span className={completed ? 'line-through' : undefined}>{title}</span>
    </button>
  )
}
