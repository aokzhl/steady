import type { TaskList, TaskOccurrence } from '@steady/task-sync'
import { listAfterAdding } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react'
import { NoticeBar, useNotice } from '@/shared/ui/notice'
import { useLastList } from '../model/last-list'
import { useStorage, type TaskStorage } from '../model/task-list'
import { restoreTask } from '../model/task-note'
import { useToday } from '../model/today'
import { tasksFor } from '../service/task-spaces'

type AddedTask = {
  id: string
  /** Whether its details open too, as after the full form. */
  details: boolean
}

/** The open space of the guest or an account. */
export type Space = {
  owner: string
  /** Why a list may be empty; null until it is known. */
  storage: TaskStorage | null
  /** The file could not be opened or read, so nothing can be written either. */
  unreadable: boolean
  /** Counts the openings of the file; the watches start anew with each. */
  opening: number
  /** Opens the file and the list the user left it at anew. */
  retry: () => void
  retrying: boolean
  /** The task just added, until its list has brought it into view or opened its details. */
  added: AddedTask | null
  /**
   * Shows a task just added, in «Входящие» if the current list has no place for it, and offers to
   * undo it.
   */
  showAdded: (task: TaskOccurrence, options?: { details: boolean }) => void
  clearAdded: () => void
  /** Tells that the user moved a task to «Удалённые» and offers to bring it back. */
  tellDeleted: (task: { taskId: string }) => void
  /** What the last command did, with «Отменить». */
  notice: ReturnType<typeof useNotice>
}

/** Whose tasks the screen shows and where the user is in them. */
type Tasks = {
  /** The current local day, which the lists are watched for. */
  today: string
  list: TaskList
  showList: (list: TaskList) => void
  /** Null while the account cannot be read, so there are no tasks to show. */
  space: Space | null
}

const TasksContext = createContext<Tasks | null | undefined>(undefined)

/** The tasks on screen; null until the owner and the list they were left at are known. */
export function useRestoredTasks() {
  const tasks = use(TasksContext)
  if (tasks === undefined) throw new Error('Tasks are read outside TasksProvider')
  return tasks
}

/** The tasks on screen, for what shows only once their list is known. */
export function useTasks() {
  const tasks = useRestoredTasks()
  if (tasks === null) throw new Error('Tasks are shown before their list is restored')
  return tasks
}

/**
 * The tasks of `owner` on a screen: the current day and the list, first the one the user left
 * this owner at. Another owner starts the screen anew; nothing of the previous one stays.
 */
export function TasksProvider({
  owner,
  checking,
  children,
}: {
  /** The guest or the account; null while it is not known. */
  owner: string | null
  /** Whether the owner is still being found out. */
  checking: boolean
  children: ReactNode
}) {
  if (owner !== null)
    return (
      <OpenTasks key={owner} owner={owner}>
        {children}
      </OpenTasks>
    )
  if (checking) return <TasksContext value={null}>{children}</TasksContext>
  return <NoSpace>{children}</NoSpace>
}

/** The lists while the account cannot be read: nothing is in them and no list is kept. */
function NoSpace({ children }: { children: ReactNode }) {
  const today = useToday()
  const [list, showList] = useState(firstView.list)
  return <TasksContext value={{ today, list, showList, space: null }}>{children}</TasksContext>
}

function OpenTasks({ owner, children }: { owner: string; children: ReactNode }) {
  const today = useToday()
  const { list, restore, show } = useLastList(owner)
  const { storage, unreadable, opening, reopen } = useStorage(owner)
  const [added, setAdded] = useState<AddedTask | null>(null)
  const notice = useNotice()
  // A task may be written after its sheet was closed and another list opened.
  const current = useRef(list)
  useEffect(() => {
    current.current = list
  }, [list])
  if (list === null) return <TasksContext value={null}>{children}</TasksContext>
  const space: Space = {
    owner,
    storage,
    unreadable,
    opening,
    retry: () => reopen.mutate(restore),
    retrying: reopen.isPending,
    added,
    showAdded(task, { details } = { details: false }) {
      const shown = current.current ?? list
      const after = listAfterAdding(shown, today, task)
      // No task added on the phone has a project until #209.
      const next = typeof after === 'string' ? after : 'inbox'
      if (next !== shown) show(next)
      setAdded({ id: task.id, details })
      notice.show({
        label: 'Задача создана',
        failure: 'Не удалось отменить добавление.',
        undo: () => tasksFor(owner).undoCreation(task.taskId),
      })
    },
    clearAdded: () => setAdded(null),
    tellDeleted: ({ taskId }) =>
      notice.show({
        label: 'Задача перемещена в «Удалённые»',
        failure: 'Не удалось восстановить задачу.',
        undo: () => restoreTask(owner, taskId),
      }),
    notice,
  }
  return <TasksContext value={{ today, list, showList: show, space }}>{children}</TasksContext>
}

/** What the last command did, at the bottom of the screen until its details show it. */
export function TaskNotice() {
  const space = useRestoredTasks()?.space
  return space && <NoticeBar notice={space.notice} />
}
