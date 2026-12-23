import { useId, type ComponentProps, type Ref } from 'react'
import { CalendarDays, RotateCcw } from 'lucide-react'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { priorityFlagLabel, priorityLabel } from '@steady/task-sync/task-priority'
import { completionLabel, taskRowMeta } from '@steady/task-sync/task-row'
import { projectLabel } from '@steady/task-sync/project'
import { rowLabels } from '@steady/task-sync/label'
import { RowLabels } from '@/modules/labels'
import { ProjectDot } from '@/modules/projects'
import type { TaskLabel, TaskOccurrence, TaskPriority, TaskProject } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { PriorityFlag } from './priority-picker'
import { TimeToolsMenu } from './time-tools-menu'

type TaskRowProps = {
  title: string
  /** The priority of the task; its flag shows only when it has one. */
  priority?: TaskPriority | null
  /** The project the row names; null where the list or its group already does. */
  project?: TaskProject | null
  labels?: readonly TaskLabel[]
  /** Whether the task can only be read, as in an archived project. */
  readOnly?: boolean
  completed: boolean
  onCompletedChange: (completed: boolean) => void
  /** The planned day, `YYYY-MM-DD`, or null without a date. */
  day: string | null
  /** The current local day, which the planned day reads relative to. */
  today: string
  /** The planned time in minutes since midnight, if the task has one. */
  minutes?: number | null
  /** The moment of the mark, which a row of «Выполненные» shows instead of the planned day. */
  completedAt?: string | null
  /**
   * A deleted task: when it was deleted and how to bring it back. Its row has «Восстановить» in
   * place of the checkbox and no time tools.
   */
  deleted?: { at: string; restore: () => void } | null
  /** The delivery of an account task; its note follows the day in the metadata line. */
  delivery?: TaskOccurrence['delivery']
  /** Opens the details of a task that has them; the title of any other task is plain text. */
  details?: { open: () => void; selected: boolean; ref: Ref<HTMLButtonElement> }
} & Omit<ComponentProps<'div'>, 'title'>

/**
 * A task in a list of variant A: the completion checkbox, the title over the metadata line,
 * the flag of its priority and ▶ with the time tools. Guest and account tasks share it.
 */
export function TaskRow({
  title,
  priority = null,
  project = null,
  labels = [],
  readOnly = false,
  completed,
  onCompletedChange,
  day,
  today,
  minutes = null,
  completedAt = null,
  deleted = null,
  delivery,
  details,
  ...row
}: TaskRowProps) {
  const id = useId()
  const meta = taskRowMeta({
    day,
    today,
    completed,
    minutes,
    completedAt,
    deletedAt: deleted?.at ?? null,
    ...(delivery ? { delivery } : {}),
  })
  const labelNames = rowLabels(labels).label
  // Until the user can choose between the local and Focus's value, the mark stays locked.
  const unaccepted = delivery ? awaitsChoice(delivery) : false
  const text = (
    <>
      <span
        id={id + 'title'}
        className={'task-title ' + (completed ? 'text-muted-foreground line-through' : '')}
      >
        {title}
      </span>
      <span id={id + 'meta'} className="task-meta">
        {meta.schedule !== null && (
          // An overdue day stands out; a screen reader hears it from the group «Просроченные» in
          // Today and from the past day itself in the other lists.
          <span className="task-date" data-overdue={meta.overdue || undefined}>
            <CalendarDays aria-hidden />
            {meta.schedule}
          </span>
        )}
        {project && (
          <span className="task-project">
            <ProjectDot project={project} />
            {projectLabel(project)}
          </span>
        )}
        <RowLabels labels={labels} />
        {meta.note && delivery && (
          <span
            id={id + 'note'}
            data-delivery={delivery.state}
            className={unaccepted ? 'text-destructive' : undefined}
          >
            {meta.note}
          </span>
        )}
      </span>
      {labelNames && (
        <span id={id + 'labels'} className="sr-only">
          {labelNames}
        </span>
      )}
    </>
  )
  return (
    <div {...row} data-selected={details?.selected || undefined} className="task-row">
      {deleted ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={'Восстановить: ' + title}
          onClick={deleted.restore}
        >
          <RotateCcw />
        </Button>
      ) : (
        <Checkbox
          aria-label={completionLabel(title)}
          checked={completed}
          disabled={unaccepted || readOnly}
          aria-describedby={meta.note ? id + 'note' : undefined}
          onCheckedChange={(checked) => onCompletedChange(checked === true)}
        />
      )}
      {details ? (
        <button
          ref={details.ref}
          type="button"
          aria-labelledby={id + 'title' + (labelNames ? ` ${id}labels` : '')}
          aria-describedby={id + 'meta' + (priority ? ` ${id}flag` : '')}
          aria-current={details.selected || undefined}
          className="task-open"
          onClick={details.open}
        >
          {text}
        </button>
      ) : (
        <div className="task-open">{text}</div>
      )}
      {priority && (
        <span
          id={id + 'flag'}
          role="img"
          aria-label={priorityFlagLabel(priority)}
          title={priorityLabel(priority)}
          className="task-flag"
        >
          <PriorityFlag priority={priority} />
        </span>
      )}
      {/* A completed task has no time to spend on it, as in the design; its flag stays in the
          column of the others. */}
      {!completed && !deleted && !readOnly && <TimeToolsMenu title={title} variant="row" />}
      {completed && !deleted && priority && <span aria-hidden className="task-tools-gap" />}
    </div>
  )
}
