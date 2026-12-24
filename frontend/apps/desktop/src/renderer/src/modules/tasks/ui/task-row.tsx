import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type Ref } from 'react'
import {
  CalendarDays,
  ChevronRight,
  ListChecks,
  Repeat2,
  RotateCcw,
  SkipForward,
  Undo2,
} from 'lucide-react'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { priorityFlagLabel, priorityLabel } from '@steady/task-sync/task-priority'
import { completionLabel, taskRowMeta } from '@steady/task-sync/task-row'
import { projectLabel } from '@steady/task-sync/project'
import { subtaskProgress, type SubtaskProgress } from '@steady/task-sync/subtask'
import { rowLabels } from '@steady/task-sync/label'
import { RowLabels } from '@/modules/labels'
import { ProjectDot } from '@/modules/projects'
import { repeatName } from '@steady/task-sync/series'
import type { TaskLabel, TaskOccurrence, TaskPriority, TaskProject } from '@/shared/api'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { PriorityFlag } from './priority-picker'
import { TimeToolsMenu } from './time-tools-menu'

/** Whether the mark a row shows is of this user, so that it is drawn: `marking` as it changed. */
export function useOwnMark(completed: boolean, marking: boolean) {
  const [mark, setMark] = useState({ completed, own: false })
  if (mark.completed === completed) return mark.own
  setMark({ completed, own: marking })
  return marking
}

/** A title, struck through from its start once it is done. */
export function Struck({ done, own, children }: { done: boolean; own: boolean; children: string }) {
  return (
    <span className="struck" data-done={done || undefined} data-own={own || undefined}>
      {children}
    </span>
  )
}

type TaskRowProps = {
  /** Its id, for the time tools. */
  occurrence: string
  title: string
  /** The priority of the task; its flag shows only when it has one. */
  priority?: TaskPriority | null
  /** The project the row names; null where the list or its group already does. */
  project?: TaskProject | null
  labels?: readonly TaskLabel[]
  /** Whether the task can only be read, as in an archived project. */
  readOnly?: boolean
  completed: boolean
  /** Whether the user is marking it now, here or in its details. */
  marking?: boolean
  onCompletedChange: (completed: boolean) => void
  /** An occurrence of a week, which can be skipped, and whether it is; null for any other. */
  skip?: {
    on: boolean
    set: (skipped: boolean) => void
    /** Takes the focus once the week is skipped and its row leaves the list; null while it stays. */
    onLeave: (() => void) | null
  } | null
  /** The planned day, `YYYY-MM-DD`, or null without a date. */
  day: string | null
  /** The current local day, which the planned day reads relative to. */
  today: string
  /** The planned time in minutes since midnight, if the task has one. */
  minutes?: number | null
  /** What an occurrence of a repeating task is of; null for a one-off task. */
  series?: TaskOccurrence['series']
  /** The moment of the mark, which a row of «Выполненные» shows instead of the planned day. */
  completedAt?: string | null
  /**
   * A deleted task: when it was deleted and how to bring it back. Its row has «Восстановить» in
   * place of the checkbox and no time tools.
   */
  deleted?: {
    at: string
    restore: () => void
    /** Why it cannot come back by itself, as a subtask of a deleted task; null when it can. */
    problem: string | null
  } | null
  /** How many of its subtasks are done; null without subtasks. */
  progress?: SubtaskProgress | null
  /** The arrow that shows the subtasks under the row; null without one. See `childrenShown`. */
  subtasks?: { open: boolean; fixed: boolean; onToggle: () => void } | null
  /** Whether the row only tells where a subtask belongs: it is dimmed and takes no mark. */
  contextOnly?: boolean
  /** The delivery of an account task; its note follows the day in the metadata line. */
  delivery?: TaskOccurrence['delivery']
  /** Opens the details of a task that has them; the title of any other task is plain text. */
  details?: { open: () => void; selected: boolean; ref: Ref<HTMLButtonElement> }
} & Omit<ComponentProps<'div'>, 'title'>

/**
 * A task in a list of variant A: the completion checkbox, or the mark of a skipped week, the title over the metadata line,
 * the flag of its priority and ▶ with the time tools. Guest and account tasks share it.
 */
export function TaskRow({
  occurrence,
  title,
  priority = null,
  project = null,
  labels = [],
  readOnly = false,
  completed,
  marking = false,
  onCompletedChange,
  skip = null,
  day,
  today,
  minutes = null,
  series = null,
  completedAt = null,
  deleted = null,
  progress = null,
  subtasks = null,
  contextOnly = false,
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
    series,
    ...(delivery ? { delivery } : {}),
  })
  const skipped = skip?.on ?? false
  const own = useOwnMark(completed, marking)
  const back = useRef<HTMLButtonElement>(null)
  const checkbox = useRef<HTMLButtonElement>(null)
  /** Whether the week was just skipped by the menu, which goes away with its button and the focus. */
  const skippedHere = useRef(false)
  useLayoutEffect(() => {
    if (skipped && skippedHere.current) back.current?.focus()
  }, [skipped])
  const labelNames = rowLabels(labels).label
  const done = subtaskProgress(progress)
  // Until the user can choose between the local and Focus's value, the mark stays locked.
  const unaccepted = delivery ? awaitsChoice(delivery) : false
  const text = (
    <>
      <span
        id={id + 'title'}
        className={'task-title ' + (completed || skipped ? 'text-muted-foreground' : '')}
      >
        <Struck done={completed} own={own}>
          {title}
        </Struck>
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
        {skipped && (
          <Badge variant="outline" className="task-label skip-badge">
            Пропущено
          </Badge>
        )}
        {series && (
          <span className="task-repeat">
            <Repeat2 aria-hidden />
            <span className="sr-only">{repeatName({ series })}</span>
          </span>
        )}
        {project && (
          <span className="task-project">
            <ProjectDot project={project} />
            {projectLabel(project)}
          </span>
        )}
        {done && (
          <span>
            <ListChecks aria-hidden />
            <span aria-hidden>{done.short}</span>
            <span className="sr-only">{done.label}</span>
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
    <div
      {...row}
      data-selected={details?.selected || undefined}
      data-context={contextOnly || undefined}
      className="task-row"
    >
      {subtasks && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="row-expand"
          aria-label={'Подзадачи: ' + title}
          aria-expanded={subtasks.open}
          disabled={subtasks.fixed}
          onClick={subtasks.onToggle}
        >
          <ChevronRight />
        </Button>
      )}
      {deleted ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={'Восстановить: ' + title}
          title={deleted.problem ?? undefined}
          disabled={deleted.problem !== null}
          onClick={deleted.restore}
        >
          <RotateCcw />
        </Button>
      ) : skipped ? (
        <span aria-hidden className="skip-mark">
          <SkipForward />
        </span>
      ) : (
        <Checkbox
          ref={checkbox}
          aria-label={completionLabel(title)}
          checked={completed}
          own={own}
          disabled={unaccepted || readOnly || contextOnly}
          aria-describedby={meta.note ? id + 'note' : undefined}
          // A double click is one press: another task may have come under it.
          onClick={(event) => event.detail > 1 && event.preventDefault()}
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
      {skip && skipped && !deleted && !readOnly && (
        <Button
          ref={back}
          type="button"
          variant="ghost"
          size="xs"
          className="shrink-0 text-muted-foreground"
          aria-label={'Вернуть: ' + title}
          disabled={unaccepted}
          onClick={(event) => {
            // The mark comes back in place of the button, which had the focus.
            if (event.detail > 1) return
            skippedHere.current = false
            skip.set(false)
            requestAnimationFrame(() => checkbox.current?.focus())
          }}
        >
          <Undo2 /> Вернуть
        </Button>
      )}
      {/* A completed task has no time to spend on it, as in the design; its flag stays in the
          column of the others. */}
      {!completed && !skipped && !deleted && !readOnly && !contextOnly && (
        <TimeToolsMenu
          occurrence={occurrence}
          title={title}
          variant="row"
          skip={
            skip && !unaccepted
              ? {
                  run() {
                    skippedHere.current = true
                    skip.set(true)
                  },
                  onClosed(event) {
                    if (!skippedHere.current) return
                    event.preventDefault()
                    if (skip.onLeave) skip.onLeave()
                    else back.current?.focus()
                  },
                }
              : null
          }
        />
      )}
      {(completed || contextOnly) && !deleted && priority && (
        <span aria-hidden className="task-tools-gap" />
      )}
    </div>
  )
}
