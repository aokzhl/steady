import type { ListedRecord, TaskListItem } from '@steady/task-sync'
import { isArchived, rowCompletedAt, rowProject } from '@steady/task-sync/task-list'
import type { TasksStore } from '@steady/stores'
import { compareStructural, computed } from 'mobx'
import { observer } from 'mobx-react-lite'
import { memo, useMemo } from 'react'
import type { ListRows } from '../model/list-rows'
import type { RowActions } from '../model/screen-tasks'
import { useAskedMark, TaskWithSubtasks } from './task-items'
import { ChildRow } from './task-row'

/** What a row tells: of its subtasks, which have rows of their own, only whether they are done. */
const told = ({ children, ...item }: TaskListItem) => ({
  ...item,
  children: children.map(({ id, completed, skipped }) => ({ id, completed, skipped })),
})
const isSameRow = (before: TaskListItem | null, next: TaskListItem | null) =>
  before === next || (before && next ? compareStructural(told(before), told(next)) : false)

/**
 * The task of a row as it shows now, anew only with what the row tells. A row that leaves the list is
 * still drawn as it closes: it stays as it was last.
 */
function useItem(tasks: TasksStore, row: ListedRecord) {
  return useMemo(() => {
    let last: TaskListItem | null = null
    const read = () => {
      // The records may have gone on before the list is drawn with its new rows.
      const isWhole = [row, ...row.children].every(({ id }) => tasks.occurrence(id))
      if (isWhole) last = tasks.itemOf(row)
      return last
    }
    return computed(read, { equals: isSameRow })
  }, [tasks, row]).get()
}

type RowProps = {
  row: ListedRecord
  shown: ListRows
  actions: RowActions
}

/**
 * A row of the open list. It follows its own task alone: another one that changes does not draw it anew.
 */
export const ListRow = observer(function ListRow({ row, shown, actions }: RowProps) {
  const { stores, working } = shown.space
  const { tasks, place } = stores
  const item = useItem(tasks, row)
  const taskId = item?.taskId
  const isExpanded = useMemo(
    () => computed(() => !!taskId && (place.view?.expanded.includes(taskId) ?? false)),
    [place, taskId],
  )
  const mark = useAskedMark(row.id, actions.mark)
  if (!item) return null
  return (
    <TaskWithSubtasks
      item={item}
      today={shown.day}
      expanded={isExpanded.get()}
      project={rowProject(shown.list, item)}
      completedAt={rowCompletedAt(shown.list, working, item)}
      actions={actions}
      completed={item.completed}
      asked={mark.asked}
      onCompletedChange={(completed) => void mark.change(completed)}
    >
      {row.children.map((child) => (
        <ListChild key={child.id} row={child} shown={shown} actions={actions} />
      ))}
    </TaskWithSubtasks>
  )
})

/**
 * A subtask under its row, which follows its own task as well. Its place comes anew with each count of its
 * task, and is the same one as long as it says the same.
 */
const ListChild = memo(
  observer(function ListChild({ row, shown, actions }: RowProps) {
    const item = useItem(shown.space.stores.tasks, row)
    const mark = useAskedMark(row.id, actions.mark)
    if (!item) return null
    return (
      <ChildRow
        child={item}
        asked={mark.asked}
        readOnly={isArchived(item)}
        onCompletedChange={(completed) => void mark.change(completed)}
        onOpen={() => actions.open(row.id)}
      />
    )
  }),
  (before, next) =>
    before.shown === next.shown &&
    before.actions === next.actions &&
    compareStructural(before.row, next.row),
)
