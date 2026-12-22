import { createContext, use, useState, type ReactNode } from 'react'
import { firstView } from '@steady/task-sync/view-state'
import type { TaskList, ViewState } from '@/shared/api'
import { useTaskSpace } from '../model/task-space'
import { useToday } from '../model/today'
import { useViewState } from '../model/view-state'

/** Where the user is in the tasks: the list, the selected task and the sidebar. */
type Navigation = {
  /** The current local day, which the lists are watched for. */
  today: string
  list: TaskList
  /** Opens `list`, with `occurrence` selected if given. */
  showList: (list: TaskList, occurrence?: string) => void
  /** Counts the choices of a list; each one leaves the details for the list. */
  visit: number
  sidebarHidden: boolean
  toggleSidebar: () => void
}

type OpenSpace = ReturnType<typeof useTaskSpace> & {
  /** The selected task: the one the user opened if the list shows it, else the first. */
  selectedId: string | null
  select: (id: string) => void
  /**
   * Reads the tasks and the place anew after they could not be read; with `keepList`, as for a
   * title typed for the day of the list, the list stays.
   */
  retry: (keepList: boolean) => void
}

type Tasks = Navigation & { space: OpenSpace | null }

const TasksContext = createContext<Tasks | null | undefined>(undefined)

/** The tasks of the window; null until the place the user left them at is known. */
export function useRestoredTasks() {
  const tasks = use(TasksContext)
  if (tasks === undefined) throw new Error('Tasks are read outside TasksProvider')
  return tasks
}

/** The tasks of the window, for what shows only at a known place. */
export function useTasks() {
  const tasks = useRestoredTasks()
  if (tasks === null) throw new Error('Tasks are shown before their place is restored')
  return tasks
}

type TasksProviderProps = {
  /** The scope of the account context; null without tasks to show. */
  scope: string | null
  /** Whether the account context is still being read, so its scope is not known yet. */
  checking: boolean
  children: ReactNode
}

/**
 * Opens the task space of the account context for the window: the guest's or the account's,
 * which main chooses by `scope`, at the place the user left it. A new scope opens its own tasks
 * and place anew; nothing of the previous one stays.
 */
export function TasksProvider({ scope, checking, children }: TasksProviderProps) {
  if (scope)
    return (
      <OpenTasks key={scope} scope={scope}>
        {children}
      </OpenTasks>
    )
  if (checking) return <TasksContext value={null}>{children}</TasksContext>
  return <NoSpace>{children}</NoSpace>
}

function useNavigation(view: ViewState, move: (change: Partial<ViewState>) => void): Navigation {
  const today = useToday()
  const [visit, setVisit] = useState(0)
  return {
    today,
    list: view.list,
    showList(list, occurrence) {
      setVisit((visits) => visits + 1)
      move(occurrence === undefined ? { list } : { list, occurrence })
    },
    visit,
    sidebarHidden: view.sidebarHidden,
    toggleSidebar: () => move({ sidebarHidden: !view.sidebarHidden }),
  }
}

/** The window without a space, as when the account cannot be read: a place it does not keep. */
function NoSpace({ children }: { children: ReactNode }) {
  const [view, setView] = useState(firstView)
  const navigation = useNavigation(view, (change) => setView({ ...view, ...change }))
  return <TasksContext value={{ ...navigation, space: null }}>{children}</TasksContext>
}

function OpenTasks({ scope, children }: { scope: string; children: ReactNode }) {
  const { view, restore, move } = useViewState(scope)
  const navigation = useNavigation(view ?? firstView, move)
  const space = useTaskSpace(scope, view && navigation.list, navigation.today)
  if (!view) return <TasksContext value={null}>{children}</TasksContext>
  const { items } = space
  const selected = items?.find((item) => item.id === view.occurrence) ?? items?.[0] ?? null
  return (
    <TasksContext
      value={{
        ...navigation,
        space: {
          ...space,
          selectedId: selected?.id ?? null,
          select(occurrence) {
            if (occurrence !== view.occurrence) move({ occurrence })
          },
          retry(keepList) {
            if (keepList) move({ list: view.list })
            space.reopen.mutate(restore)
          },
        },
      }}
    >
      {children}
    </TasksContext>
  )
}
