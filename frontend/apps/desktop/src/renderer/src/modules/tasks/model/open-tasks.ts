import { useEffect, useState } from 'react'
import { watchTaskList, type TaskListItem } from '@/shared/api'

const none: readonly TaskListItem[] = []
/** A done task with an open subtask is in the list, but nothing starts for it. */
const isOpen = ({ completed, skipped }: TaskListItem) => !completed && !skipped

/**
 * The open tasks of the space of `scope`, live, in the order of «Все задачи»: a repeating one by its
 * current occurrence. Empty until they are read; the pages with tasks report a space that cannot be.
 */
export function useOpenTasks(scope: string, opening: number, today: string) {
  const [items, setItems] = useState(none)
  useEffect(
    () => watchTaskList(scope, 'all', today, (read) => read && setItems(read.filter(isOpen))),
    [scope, opening, today],
  )
  return items
}
