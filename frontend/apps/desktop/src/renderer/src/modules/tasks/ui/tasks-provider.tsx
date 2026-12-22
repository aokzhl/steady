import { createContext, use, useState, type ReactNode } from 'react'
import type { TaskList } from '@/shared/api'
import { useTaskSpace } from '../model/task-space'
import { useToday } from '../model/today'

/** Where the user is in the tasks: the list, the selected task and the sidebar. */
type Navigation = {
  /** The current local day, which the lists are watched for. */
  today: string
  list: TaskList
  showList: (list: TaskList) => void
  sidebarHidden: boolean
  toggleSidebar: () => void
}

type OpenSpace = ReturnType<typeof useTaskSpace> & {
  /** The selected task: the one the user opened if the list shows it, else the first. */
  selectedId: string | null
  select: (id: string) => void
}

type Tasks = Navigation & { space: OpenSpace | null }

const TasksContext = createContext<Tasks | undefined>(undefined)

export function useTasks() {
  const tasks = use(TasksContext)
  if (tasks === undefined) throw new Error('Tasks are read outside TasksProvider')
  return tasks
}

type TasksProviderProps = { scope: string | null; children: ReactNode }

/**
 * Opens the task space of the account context for the window: the guest's or the account's,
 * which main chooses by `scope`. A new scope opens its tasks anew and drops the selection; the
 * list and the sidebar stay. Without a scope, as while the context is checked, there are no
 * tasks to show. Keeping the place after a restart is #150.
 */
export function TasksProvider({ scope, children }: TasksProviderProps) {
  const today = useToday()
  const [list, showList] = useState<TaskList>('today')
  const [sidebarHidden, setSidebarHidden] = useState(false)
  const navigation: Navigation = {
    today,
    list,
    showList,
    sidebarHidden,
    toggleSidebar: () => setSidebarHidden((hidden) => !hidden),
  }
  if (!scope) return <TasksContext value={{ ...navigation, space: null }}>{children}</TasksContext>
  return (
    <OpenTasks key={scope} scope={scope} navigation={navigation}>
      {children}
    </OpenTasks>
  )
}

function OpenTasks({
  scope,
  navigation,
  children,
}: {
  scope: string
  navigation: Navigation
  children: ReactNode
}) {
  const space = useTaskSpace(scope, navigation.list, navigation.today)
  const [selectedId, select] = useState<string | null>(null)
  const { items } = space
  const selected = items?.find((item) => item.id === selectedId) ?? items?.[0] ?? null
  return (
    <TasksContext
      value={{ ...navigation, space: { ...space, selectedId: selected?.id ?? null, select } }}
    >
      {children}
    </TasksContext>
  )
}
