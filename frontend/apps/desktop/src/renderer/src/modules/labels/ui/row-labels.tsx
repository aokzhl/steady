import { rowLabels } from '@steady/task-sync/label'
import type { TaskLabel } from '@/shared/api'
import { Badge } from '@/shared/ui/badge'

/**
 * The labels in the metadata line of a row: two at most, then «+N». Assistive technologies get all
 * of them from the name of the row instead.
 */
export const RowLabels = ({ labels }: { labels: readonly TaskLabel[] }) => {
  const { shown, more, label } = rowLabels(labels)
  if (label === null) return null
  return (
    <span aria-hidden className="task-labels" title={label}>
      {shown.map(({ id, name }) => (
        <Badge key={id} variant="secondary" className="task-label">
          <span className="truncate">{name}</span>
        </Badge>
      ))}
      {more > 0 && (
        <Badge variant="secondary" className="task-label">
          +{more}
        </Badge>
      )}
    </span>
  )
}
