import { Inbox } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { emptyListText, firstLoadTitle, hasQuickAdd } from '@steady/task-sync/task-list'
import type { FirstLoad, ListContext, ListFilter, ProjectListItem, TaskLabel } from '@/shared/api'
import { Button } from '@/shared/ui/button'

type EmptyListProps = {
  list: ListContext
  /** The project of the list; null for a shared one. */
  project?: ProjectListItem | null
  /** Every label of the space. */
  labels: readonly TaskLabel[]
  /** Whether the space has no task at all. */
  storageEmpty: boolean
  firstLoad: FirstLoad
  filter: ListFilter
  /** «Сбросить фильтры». */
  onReset: () => void
}

/**
 * Instead of a list with nothing in it: an empty storage, an empty period and labels no task has
 * read differently, and before the account's tasks have reached this Mac neither is said.
 */
export const EmptyList = observer(function EmptyList({
  list,
  project = null,
  labels,
  storageEmpty,
  firstLoad,
  filter,
  onReset,
}: EmptyListProps) {
  const loading = firstLoadTitle(firstLoad)
  const { title, hint, reset } = emptyListText(list, filter, { project, labels }, storageEmpty)
  return (
    <div className="empty-state">
      <Inbox aria-hidden />
      <div>
        <h2>{loading ?? title}</h2>
        {loading === null && storageEmpty && hasQuickAdd(list, project) && (
          <p>Добавьте первую задачу в строке выше</p>
        )}
        {loading === null && hint !== null && <p>{hint}</p>}
      </div>
      {loading === null && reset && (
        <Button type="button" variant="secondary" size="sm" onClick={onReset}>
          Сбросить фильтры
        </Button>
      )}
    </div>
  )
})
