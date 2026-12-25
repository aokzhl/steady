import { PlaceStore } from '@steady/stores'
import { firstView } from '@steady/task-sync/view-state'
import { action, observable } from 'mobx'
import { observer } from 'mobx-react-lite'
import { createContext, use, useEffect, useState, type ReactNode } from 'react'
import { SpaceProvider, useSpace } from '@/modules/space'
import { currentDay } from '@/shared/lib/today'
import { NoticeBar } from '@/shared/ui/notice'
import { OpenSpace } from '../model/open-space'
import { Workspace } from '../model/workspace'

const TasksContext = createContext<Workspace | null | undefined>(undefined)

// The value of the Context never changes while a space is open: a component that reads these is an
// `observer` and is drawn anew only with the fields it reads.

/** The tasks on screen; null until the owner and the list they were left at are known. */
export function useRestoredTasks() {
  const tasks = use(TasksContext)
  if (tasks === undefined) throw new Error('Tasks are read outside TasksProvider')
  return tasks?.isRestored ? tasks : null
}

/** The tasks on screen, for what shows only once their list is known. */
export function useTasks() {
  const tasks = useRestoredTasks()
  if (tasks === null) throw new Error('Tasks are shown before their list is restored')
  return tasks
}

type TasksProviderProps = {
  /** The guest or the account; null while it is not known. */
  owner: string | null
  /** Whether the owner is still being found out. */
  checking: boolean
  children: ReactNode
}

/**
 * The tasks of `owner` on a screen: the current day and the list, first the one the user left
 * this owner at. Another owner starts the screen anew; nothing of the previous one stays.
 */
export const TasksProvider = ({ owner, checking, children }: TasksProviderProps) => {
  if (owner !== null)
    return (
      <SpaceProvider key={owner} owner={owner}>
        <OpenTasks owner={owner}>{children}</OpenTasks>
      </SpaceProvider>
    )
  if (checking) return <TasksContext value={null}>{children}</TasksContext>
  return <NoSpace>{children}</NoSpace>
}

const OpenTasks = ({ owner, children }: { owner: string; children: ReactNode }) => {
  const stores = useSpace()
  const [tasks] = useState(
    () => new Workspace({ day: stores, place: stores.place, space: new OpenSpace(owner, stores) }),
  )
  useEffect(() => tasks.start(), [tasks])
  return <TasksContext value={tasks}>{children}</TasksContext>
}

/** The lists while the account cannot be read: nothing is in them and no list is kept. */
const NoSpace = ({ children }: { children: ReactNode }) => {
  const [tasks] = useState(() => {
    const day = observable({
      today: currentDay(),
      setToday: action((today: string) => {
        day.today = today
      }),
    })
    const api = { readViewState: async () => firstView, saveViewState: async () => {} }
    return new Workspace({ day, place: new PlaceStore(api, firstView), space: null })
  })
  useEffect(() => tasks.start(), [tasks])
  return <TasksContext value={tasks}>{children}</TasksContext>
}

/** What the last command did, at the bottom of the screen until its details show it. */
export const TaskNotice = observer(function TaskNotice() {
  const space = useRestoredTasks()?.space
  return space && <NoticeBar notice={space.notice} />
})
