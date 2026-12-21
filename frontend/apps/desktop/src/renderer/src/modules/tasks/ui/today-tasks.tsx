import { createContext, use, type ReactNode } from 'react'
import { useDayTasks } from '../model/day-tasks'
import { DayTasks } from './day-tasks'
import { TodayHeading } from './today-heading'

type Today = ReturnType<typeof useDayTasks> | null

const TodayContext = createContext<Today | undefined>(undefined)

function useToday() {
  const today = use(TodayContext)
  if (today === undefined) throw new Error('Today is read outside TodayTasksProvider')
  return today
}

type TodayTasksProviderProps = { scope: string | null; children: ReactNode }

/**
 * Opens the task space of the account context for the list and the sidebar count: the guest's
 * or the account's, which main chooses by `scope`. A new scope opens its tasks anew; without one,
 * as while the context is checked, there are no tasks to show.
 */
export function TodayTasksProvider({ scope, children }: TodayTasksProviderProps) {
  if (!scope) return <TodayContext value={null}>{children}</TodayContext>
  return (
    <OpenToday key={scope} scope={scope}>
      {children}
    </OpenToday>
  )
}

function OpenToday({ scope, children }: { scope: string; children: ReactNode }) {
  const today = useDayTasks(scope)
  return <TodayContext value={today}>{children}</TodayContext>
}

/** The number of open tasks of Today, for the sidebar; nothing when none are open. */
export function TodayCount() {
  const today = useToday()
  const open = today?.tasks?.filter((task) => !task.completed).length ?? 0
  return open ? <small>{open}</small> : null
}

/** The list of Today with the details of the selected task beside it. */
export function TodayTasks() {
  const today = useToday()
  if (today) return <DayTasks {...today} />
  return (
    <main data-task-list="" className="workspace">
      <TodayHeading />
    </main>
  )
}
