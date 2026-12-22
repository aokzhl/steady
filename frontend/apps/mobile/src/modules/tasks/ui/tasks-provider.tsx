import type { TaskList, TaskOccurrence } from '@steady/task-sync'
import { listAfterAdding } from '@steady/task-sync/task-list'
import { createContext, use, useState, type ReactNode } from 'react'
import { useToday } from '../model/today'

/** Whose tasks the screen shows and where the user is in them. */
type Tasks = {
  /** The guest or the account whose space is open; null while the account is checked. */
  owner: string | null
  /** The current local day, which the lists are watched for. */
  today: string
  list: TaskList
  showList: (list: TaskList) => void
  /** The id of the task just added, until its list has brought it into view. */
  added: string | null
  /** Shows a task just added: in «Входящие» if the current list has no place for it. */
  showAdded: (task: TaskOccurrence) => void
  clearAdded: () => void
}

const TasksContext = createContext<Tasks | undefined>(undefined)

export function useTasks() {
  const tasks = use(TasksContext)
  if (tasks === undefined) throw new Error('Tasks are read outside TasksProvider')
  return tasks
}

/**
 * The tasks of `owner` on a screen: the current list and the current day. The list stays when the
 * owner changes. Keeping it after a restart is #200.
 */
export function TasksProvider({ owner, children }: { owner: string | null; children: ReactNode }) {
  const today = useToday()
  const [list, showList] = useState<TaskList>('today')
  const [added, setAdded] = useState<string | null>(null)
  function showAdded(task: TaskOccurrence) {
    showList(listAfterAdding(list, today, task))
    setAdded(task.id)
  }
  return (
    <TasksContext
      value={{
        owner,
        today,
        list,
        showList,
        added,
        showAdded,
        clearAdded: () => setAdded(null),
      }}
    >
      {children}
    </TasksContext>
  )
}
