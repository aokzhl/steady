import type { TaskOccurrence } from '@steady/task-sync'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { accountTasksFor } from '../service/account-task-space'

function localDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

type DayTasks = { owner: string; tasks: TaskOccurrence[] | null; failed: boolean }

/** The account's tasks for today, live from its local copy. */
export function useAccountDayTasks(owner: string) {
  const [day] = useState(() => localDay(new Date()))
  const [state, setState] = useState<DayTasks>({ owner, tasks: null, failed: false })
  useEffect(() => {
    let active = true
    let stop = () => {}
    const failed = (error: unknown) => {
      console.error('Steady account tasks', error)
      if (active) setState({ owner, tasks: null, failed: true })
    }
    // Opening the file or the watch can fail; the list reports it instead of the screen.
    void Promise.resolve()
      .then(() => {
        if (!active) return
        stop = accountTasksFor(owner).watchDay(
          day,
          (tasks) => setState({ owner, tasks, failed: false }),
          failed,
        )
      })
      .catch(failed)
    return () => {
      active = false
      stop()
    }
  }, [owner, day])
  // The mark arrives through the live list; the command only reports a failure.
  const complete = useMutation({
    mutationFn: async ({ id, completed }: { id: string; completed: boolean }) =>
      accountTasksFor(owner).setCompleted(id, completed),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  // Never show one account's list under another while the new watch starts.
  const list = state.owner === owner ? state : { owner, tasks: null, failed: false }
  return { ...list, complete }
}
