import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createTask, watchDayTasks, type TaskOccurrence } from '@/shared/api'

function localDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Account tasks for today in the open account scope, live from the account's local copy. */
export function useAccountDayTasks(scope: string) {
  const [day] = useState(() => localDay(new Date()))
  const [tasks, setTasks] = useState<TaskOccurrence[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(
    () =>
      watchDayTasks(scope, day, (next) => {
        setFailed(next === null)
        if (next) setTasks(next)
      }),
    [scope, day],
  )
  // The new task arrives through the live list, so the command keeps no result.
  const create = useMutation({
    mutationFn: (title: string) => createTask(scope, { title, day }),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  return { tasks, failed, create }
}
