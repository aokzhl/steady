import { useId, type ComponentProps, type Ref } from 'react'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { rowLabels } from '@steady/task-sync/label'
import { pathLabel } from '@steady/task-sync/subtask'
import { completionLabel } from '@steady/task-sync/task-row'
import { RowLabels } from '@/modules/labels'
import type { TaskListItem } from '@/shared/api'
import { Checkbox } from '@/shared/ui/checkbox'
import { Struck, useOwnMark } from '../../commons/ui/struck'

type SubtaskRowProps = {
  subtask: TaskListItem
  /** Whether it can only be read, as in an archived project. */
  readOnly: boolean
  /** Whether the user is marking it now, here or in its details. */
  marking: boolean
  onCompletedChange: (completed: boolean) => void
  details: { open: () => void; selected: boolean; ref: Ref<HTMLButtonElement> }
} & ComponentProps<'div'>

/**
 * A subtask under the row of its task: the checkbox and the title over its labels. The day and the
 * project are the ones of the task, and it has no priority (Q5 (#136)).
 */
export const SubtaskRow = ({
  subtask,
  readOnly,
  marking,
  onCompletedChange,
  details,
  ...row
}: SubtaskRowProps) => {
  const { title, completed, labels, delivery } = subtask
  const id = useId()
  const own = useOwnMark(completed, marking)
  const note = deliveryNote(delivery)
  const unaccepted = awaitsChoice(delivery)
  const labelNames = rowLabels(labels).label
  return (
    <div {...row} data-selected={details.selected || undefined} className="task-row subtask-row">
      <Checkbox
        aria-label={completionLabel(title)}
        aria-describedby={note ? id + 'note' : undefined}
        checked={completed}
        own={own}
        disabled={unaccepted || readOnly}
        onCheckedChange={(checked) => onCompletedChange(checked === true)}
      />
      <button
        ref={details.ref}
        type="button"
        aria-label={pathLabel(subtask) + (labelNames ? `. ${labelNames}` : '')}
        aria-describedby={note ? id + 'note' : undefined}
        aria-current={details.selected || undefined}
        className="task-open"
        onClick={details.open}
      >
        <span className={'task-title ' + (completed ? 'text-muted-foreground' : '')}>
          <Struck done={completed} own={own}>
            {title}
          </Struck>
        </span>
        {(labels.length > 0 || note) && (
          <span className="task-meta">
            <RowLabels labels={labels} />
            {note && (
              <span
                id={id + 'note'}
                data-delivery={delivery.state}
                className={unaccepted ? 'text-destructive' : undefined}
              >
                {note}
              </span>
            )}
          </span>
        )}
      </button>
    </div>
  )
}
