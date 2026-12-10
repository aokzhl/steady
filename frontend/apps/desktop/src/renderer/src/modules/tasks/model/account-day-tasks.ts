import { useEffect, useState } from 'react'
import { watchDayTasks, type TaskOccurrence } from '@/shared/api'

function localDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Account tasks for today in the open account scope, live from the account's local copy. */
export function useAccountDayTasks(scope: string | null) {
  const [tasks, setTasks] = useState<TaskOccurrence[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!scope) return
    return watchDayTasks(scope, localDay(new Date()), (next) => {
      setFailed(next === null)
      if (next) setTasks(next)
    })
  }, [scope])
  return { tasks, failed }
}
