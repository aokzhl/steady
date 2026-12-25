import { createContext, use, useEffect, useState, type ReactNode } from 'react'
import { observer } from 'mobx-react-lite'
import { PlaceStore } from '@steady/stores'
import { localDay } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { action, observable } from 'mobx'
import { PomodoroLauncher } from '@/modules/focus'
import { SpaceProvider, useSpace } from '@/modules/space'
import { onSystemResumed } from '@/shared/api'
import { windowApi } from '../api/window-api'
import { OpenSpace } from '../model/open-space'
import { TaskWindow } from '../model/window'
import { StopSessionDialog } from './stop-session-dialog'

const TasksContext = createContext<TaskWindow | null | undefined>(undefined)

// The value of the Context never changes while a space is open: a component that reads these is an
// `observer` and is drawn anew only with the fields it reads.

/** The tasks of the window; null until the place the user left them at is known. */
export function useRestoredTasks() {
  const tasks = use(TasksContext)
  if (tasks === undefined) throw new Error('Tasks are read outside TasksProvider')
  return tasks?.isRestored ? tasks : null
}

/** The tasks of the window, for what shows only at a known place. */
export function useTasks() {
  const tasks = useRestoredTasks()
  if (tasks === null) throw new Error('Tasks are shown before their place is restored')
  return tasks
}

/**
 * Where the search of the window begins and how a result opens; null without a space to search. For
 * the page, which gives it to the search.
 */
export function useSearchPlace() {
  const tasks = useRestoredTasks()
  if (!tasks?.space) return null
  const { list, filter, today, module, space } = tasks
  return {
    scope: space.scope,
    list,
    filter,
    today,
    everywhere: module !== 'tasks',
    storageEmpty: space.stores.tasks.empty,
    open: space.openFound,
    focusList: space.focusList,
  }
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
export const TasksProvider = ({ scope, checking, children }: TasksProviderProps) => {
  if (scope)
    return (
      <SpaceProvider key={scope} scope={scope}>
        <SpaceWindow scope={scope}>{children}</SpaceWindow>
      </SpaceProvider>
    )
  if (checking) return <TasksContext value={null}>{children}</TasksContext>
  return <BareWindow>{children}</BareWindow>
}

const SpaceWindow = ({ scope, children }: { scope: string; children: ReactNode }) => {
  const stores = useSpace()
  const [tasks] = useState(() => {
    const space = new OpenSpace({ scope, stores, api: windowApi(scope) })
    return new TaskWindow({
      ...{ day: stores, place: stores.place, space },
      onResumed: onSystemResumed,
    })
  })
  useEffect(() => tasks.start(), [tasks])
  return (
    <TasksContext value={tasks}>
      {children}
      <SpaceDialogs space={tasks.space!} />
    </TasksContext>
  )
}

/** The window without a space, as when the account cannot be read: a place it does not keep. */
const BareWindow = ({ children }: { children: ReactNode }) => {
  const [tasks] = useState(() => {
    const day = observable({
      today: localDay(new Date()),
      setToday: action((today: string) => {
        day.today = today
      }),
    })
    const api = { readViewState: async () => firstView, saveViewState: async () => {} }
    const place = new PlaceStore(api, firstView)
    return new TaskWindow({ day, place, space: null, onResumed: onSystemResumed })
  })
  useEffect(() => tasks.start(), [tasks])
  return <TasksContext value={tasks}>{children}</TasksContext>
}

/** What the commands ask, above the rows: the task may leave its list, and what was typed stays. */
const SpaceDialogs = observer(function SpaceDialogs({ space }: { space: OpenSpace }) {
  const { configuring, stopping } = space
  return (
    <>
      {stopping.question && <StopSessionDialog {...stopping.question} onAnswer={stopping.answer} />}
      {configuring && (
        <PomodoroLauncher
          focus={space.stores.focus}
          scope={space.scope}
          opening={space.opening}
          occurrence={configuring.occurrence}
          title={configuring.title}
          onStart={space.launchPomodoro}
          onClose={() => space.configurePomodoro(null)}
          returnFocus={() => {
            if (configuring.from?.isConnected) return configuring.from
            space.focusList()
            return null
          }}
        />
      )}
    </>
  )
})
