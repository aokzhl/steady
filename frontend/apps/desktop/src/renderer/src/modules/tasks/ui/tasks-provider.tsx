import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react'
import { firstView } from '@steady/task-sync/view-state'
import { groupOf, listAfterAdding } from '@steady/task-sync/task-list'
import type { TaskDetails, TaskList, TaskListItem, TaskOccurrence, ViewState } from '@/shared/api'
import { useNewTask } from '../model/new-task'
import { useSelectedDetails, useTaskSpace } from '../model/task-space'
import { useTitleEdit, type TitleEdit } from '../model/title-edit'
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
  /**
   * The selected task: the last selected one while the list shows it. Without it the first task
   * takes its place and is selected from then on. A task just created and one whose title is
   * being edited stay selected also while the list does not show them.
   */
  selected: TaskListItem | null
  select: (id: string) => void
  /** The delivery of each field of the selected task; null until it is known. */
  deliveries: TaskDetails['deliveries'] | null
  /** The revision of the title `selected` shows; undefined until it is known. */
  titleRevision: number | undefined
  newTask: ReturnType<typeof useNewTask>
  /** Selects a task created with the form, in «Входящие» if the list does not show it. */
  showCreated: (task: TaskOccurrence) => void
  /** Tells about an edit of the title of the selected task, null once there is none. */
  setTitleEdit: (edit: TitleEdit | null) => void
  /** Runs what leaves the selected task once an edit of its title is saved, else stays at it. */
  afterTitle: (action: () => void) => void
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

/** A task just created as `list` will show it. */
function asListItem(list: TaskList, today: string, task: TaskOccurrence): TaskListItem {
  const { priority = null, scheduledOn = null, plannedTime = null, completedAt = null } = task
  const fields = { priority, scheduledOn, plannedTime, completedAt }
  return { ...task, ...fields, group: groupOf(list, today, task) }
}

function OpenTasks({ scope, children }: { scope: string; children: ReactNode }) {
  const { view, known, restore, move } = useViewState(scope)
  const navigation = useNavigation(view ?? firstView, move)
  const space = useTaskSpace(scope, view && navigation.list, navigation.today)
  const newTask = useNewTask(scope, navigation.list, navigation.today)
  const { editing, setTitleEdit, afterTitle } = useTitleEdit()
  /** The selected task for when the list does not show it, see `selected`. */
  const [standIn, setStandIn] = useState<TaskListItem | null>(null)
  const { items } = space
  const listed = items?.find((item) => item.id === view?.occurrence) ?? null
  const selected =
    listed ?? (standIn?.id === view?.occurrence ? standIn : null) ?? items?.[0] ?? null
  const selectedId = selected?.id ?? null
  // A created task stands in until its list shows it, an edited one while it is edited.
  if (listed && standIn !== (editing ? listed : null)) setStandIn(editing ? listed : null)
  const setEdit = useCallback(
    (edit: TitleEdit | null) => {
      setTitleEdit(edit)
      if (!edit) setStandIn(null)
    },
    [setTitleEdit],
  )
  const details = useSelectedDetails(scope, selectedId, space.opening)
  // The first task shown in place of one the list does not have is selected: neither a task that
  // comes before it now nor the return of the previous one changes the open details. A place that
  // was not read keeps what it holds until the user chooses.
  const replaced = known && selectedId !== null && selectedId !== view?.occurrence
  useEffect(() => {
    if (replaced) move({ occurrence: selectedId })
  }, [replaced, selectedId, move])
  if (!view) return <TasksContext value={null}>{children}</TasksContext>
  return (
    <TasksContext
      value={{
        ...navigation,
        showList: (list, occurrence) => afterTitle(() => navigation.showList(list, occurrence)),
        space: {
          ...space,
          selected,
          select(occurrence) {
            if (occurrence !== view.occurrence) move({ occurrence })
          },
          deliveries: details?.deliveries ?? null,
          // The list and the details arrive apart: a revision belongs to its own title only.
          titleRevision:
            details && details.title === selected?.title ? details.revisions.title : undefined,
          newTask,
          showCreated(task) {
            const { list, today } = navigation
            const next = listAfterAdding(list, today, task)
            setStandIn(asListItem(next, today, task))
            move({ list: next, occurrence: task.id })
          },
          setTitleEdit: setEdit,
          afterTitle,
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
