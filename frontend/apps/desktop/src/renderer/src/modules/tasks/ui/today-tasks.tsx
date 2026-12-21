import { createContext, use, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { parsePlannedTime } from '@steady/task-sync/task-row'
import { useAccountDayTasks } from '../model/account-day-tasks'
import { useDemoTask } from '../model/demo-task'
import { AccountDayTasks } from './account-day-tasks'
import { TaskDetails } from './task-details'
import { TaskRow } from './task-row'
import { TodayHeading } from './today-heading'

const title = 'Подготовить план на день'

type Today =
  | { kind: 'guest'; demo: ReturnType<typeof useDemoTask> }
  | { kind: 'account'; account: ReturnType<typeof useAccountDayTasks> }

const TodayContext = createContext<Today | null>(null)

function useToday() {
  const today = use(TodayContext)
  if (!today) throw new Error('Today is read outside TodayTasksProvider')
  return today
}

type TodayTasksProviderProps = { scope: string | null; accountTasks: boolean; children: ReactNode }

/**
 * Opens the tasks of Today for the list and the sidebar count. An account works with its synced
 * tasks; the demo task belongs to the guest only. A new scope opens its tasks anew.
 */
export function TodayTasksProvider({ scope, accountTasks, children }: TodayTasksProviderProps) {
  if (accountTasks && scope)
    return (
      <AccountToday key={scope} scope={scope}>
        {children}
      </AccountToday>
    )
  return (
    <GuestToday key={scope} scope={scope}>
      {children}
    </GuestToday>
  )
}

function AccountToday({ scope, children }: { scope: string; children: ReactNode }) {
  const account = useAccountDayTasks(scope)
  return <TodayContext value={{ kind: 'account', account }}>{children}</TodayContext>
}

function GuestToday({ scope, children }: { scope: string | null; children: ReactNode }) {
  const demo = useDemoTask(scope)
  return <TodayContext value={{ kind: 'guest', demo }}>{children}</TodayContext>
}

/** The number of open tasks of Today, for the sidebar; nothing when none are open. */
export function TodayCount() {
  const today = useToday()
  const open =
    today.kind === 'guest'
      ? today.demo.task && !today.demo.task.completed
        ? 1
        : 0
      : (today.account.tasks?.filter((task) => !task.completed).length ?? 0)
  return open ? <small>{open}</small> : null
}

/** The list of Today with the details of the guest task beside it. */
export function TodayTasks() {
  const today = useToday()
  if (today.kind === 'account') return <AccountDayTasks {...today.account} />
  return <GuestTasks {...today.demo} />
}

function GuestTasks({ task, error, update }: ReturnType<typeof useDemoTask>) {
  const saveError = error === 'write' && (
    <p role="alert" className="text-sm text-destructive">
      Не удалось сохранить задачу. Повторите попытку.
    </p>
  )
  // A wide window always shows the details of the guest task beside the list; a narrower one
  // shows them in place of the list while the user works in them.
  const [inDetails, setInDetails] = useState(false)
  const [focusRequest, setFocusRequest] = useState(0)
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (!inDetails && restoreFocus.current) {
      trigger.current?.focus()
      restoreFocus.current = false
    }
  }, [inDetails])
  function leaveDetails() {
    restoreFocus.current = true
    setInDetails(false)
  }

  return (
    <>
      <main data-task-list="" className="workspace">
        <TodayHeading />
        <div className="desk-content">
          {error === 'read' && <p role="alert">Не удалось открыть задачу.</p>}
          {!inDetails && saveError}
          {task && (
            <section aria-label="Задачи на сегодня">
              <TaskRow
                title={title}
                completed={task.completed}
                onCompletedChange={(completed) => void update({ completed })}
                minutes={parsePlannedTime(task.time)}
                details={{
                  ref: trigger,
                  // The only task of the guest is always the selected one.
                  selected: true,
                  open: () => {
                    setInDetails(true)
                    setFocusRequest((request) => request + 1)
                  },
                }}
              />
            </section>
          )}
        </div>
      </main>
      {task && (
        <TaskDetails
          title={title}
          time={task.time}
          completed={task.completed}
          open={inDetails}
          focusRequest={focusRequest}
          saveError={saveError}
          saveTime={(time) => update({ time })}
          setCompleted={(completed) => void update({ completed })}
          onEnter={() => setInDetails(true)}
          onLeave={leaveDetails}
        />
      )}
    </>
  )
}
