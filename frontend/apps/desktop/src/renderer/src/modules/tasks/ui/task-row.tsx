import { useId, type ComponentProps, type Ref } from 'react'
import { CalendarDays } from 'lucide-react'
import { completionLabel, type TaskRowMeta } from '@steady/task-sync/task-row'
import { Checkbox } from '@/shared/ui/checkbox'
import { TimeToolsMenu } from './time-tools-menu'

type TaskRowProps = {
  title: string
  completed: boolean
  onCompletedChange: (completed: boolean) => void
  meta: TaskRowMeta
  /** The delivery note of an account task: its id names it for the checkbox. */
  delivery?: { id: string; state: string; alarming: boolean }
  /** Locks the mark while the user cannot change it. */
  locked?: boolean
  /** Opens the details of a task that has them; the title of any other task is plain text. */
  details?: { open: () => void; expanded: boolean; ref: Ref<HTMLButtonElement> }
} & Omit<ComponentProps<'div'>, 'title'>

/**
 * A task in a list of variant A: the completion checkbox, the title over the metadata line and
 * ▶ with the time tools. Guest and account tasks share it.
 */
export function TaskRow({
  title,
  completed,
  onCompletedChange,
  meta,
  delivery,
  locked = false,
  details,
  ...row
}: TaskRowProps) {
  const id = useId()
  const text = (
    <>
      <span
        id={id + 'title'}
        className={'task-title ' + (completed ? 'text-muted-foreground line-through' : '')}
      >
        {title}
      </span>
      <span id={id + 'meta'} className="task-meta">
        <span>
          <CalendarDays aria-hidden />
          {meta.schedule}
        </span>
        {meta.note && delivery && (
          <span
            id={delivery.id}
            data-delivery={delivery.state}
            className={delivery.alarming ? 'text-destructive' : undefined}
          >
            {meta.note}
          </span>
        )}
      </span>
    </>
  )
  return (
    <div {...row} data-selected={details?.expanded || undefined} className="task-row">
      <Checkbox
        aria-label={completionLabel(title)}
        checked={completed}
        disabled={locked}
        aria-describedby={meta.note && delivery ? delivery.id : undefined}
        onCheckedChange={(checked) => onCompletedChange(checked === true)}
      />
      {details ? (
        <button
          ref={details.ref}
          type="button"
          aria-labelledby={id + 'title'}
          aria-describedby={id + 'meta'}
          aria-expanded={details.expanded}
          className="task-open"
          onClick={details.open}
        >
          {text}
        </button>
      ) : (
        <div className="task-open">{text}</div>
      )}
      <TimeToolsMenu title={title} variant="row" />
    </div>
  )
}
