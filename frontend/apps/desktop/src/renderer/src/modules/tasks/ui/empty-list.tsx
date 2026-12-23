import { Inbox } from 'lucide-react'
import { emptyListTitle, firstLoadTitle, hasQuickAdd } from '@steady/task-sync/task-list'
import type { FirstLoad, ListContext, ProjectListItem } from '@/shared/api'

type EmptyListProps = {
  list: ListContext
  /** The project of the list; null for a shared one. */
  project?: ProjectListItem | null
  /** Whether the space has no task at all. */
  storageEmpty: boolean
  firstLoad: FirstLoad
}

/**
 * Instead of a list with nothing in it: an empty storage reads differently from an empty list,
 * and before the account's tasks have reached this Mac neither is said.
 */
export function EmptyList({ list, project = null, storageEmpty, firstLoad }: EmptyListProps) {
  const loading = firstLoadTitle(firstLoad)
  return (
    <div className="empty-state">
      <Inbox aria-hidden />
      <div>
        <h2>{loading ?? emptyListTitle(list, storageEmpty)}</h2>
        {loading === null && storageEmpty && hasQuickAdd(list, project) && (
          <p>Добавьте первую задачу в строке выше</p>
        )}
      </div>
    </div>
  )
}
