import type { TaskOccurrence } from '@steady/task-sync'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { tasksFor } from '../service/task-spaces'

/** The calendar day of `date` in the device time zone, as the task space stores it. */
export function localDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** A command of the task space: its result arrives through the live list. */
const command = { retry: false, gcTime: 0, networkMode: 'always' } as const

/**
 * The tasks of `day` in the space of `owner`, the guest's or an account's, live from its local
 * file. A failed command keeps what the user entered, so the user can repeat it.
 */
export function useDayTasks(owner: string, day: string) {
  const [tasks, setTasks] = useState<TaskOccurrence[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let stop = () => {}
    const fail = (error: unknown) => {
      console.error('Steady tasks', error)
      if (active) setFailed(true)
    }
    // Opening the file or the watch can fail; the list reports it instead of the screen.
    void Promise.resolve()
      .then(() => {
        if (!active) return
        stop = tasksFor(owner).watchDay(
          day,
          (next) => {
            setTasks(next)
            setFailed(false)
          },
          fail,
        )
      })
      .catch(fail)
    return () => {
      active = false
      stop()
    }
  }, [owner, day])
  const complete = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      tasksFor(owner).setCompleted(id, completed),
    ...command,
  })
  const time = useMutation({
    mutationFn: ({ id, minutes }: { id: string; minutes: number | null }) =>
      tasksFor(owner).setPlannedTime(id, minutes),
    ...command,
  })
  /** Saves the planned time, null to remove it; true once the local file holds it. */
  async function saveTime(id: string, minutes: number | null) {
    try {
      await time.mutateAsync({ id, minutes })
      return true
    } catch {
      return false
    }
  }
  return { tasks, failed, complete, saveTime }
}

/** Creates a task for `day` in the space of `owner`; the list shows it once it is written. */
export function useCreateTask(owner: string, day: string) {
  return useMutation({
    mutationFn: (title: string) => tasksFor(owner).createTask({ title, day }),
    ...command,
  })
}
