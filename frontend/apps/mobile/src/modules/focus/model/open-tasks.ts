import { useEffect, useState } from 'react'
import { watchSpace } from '@/modules/task-space'

/** A task «Фокус» can start for, by its occurrence. */
export type OpenTask = { occurrence: string; title: string }

/** The open tasks of `owner` for the day `today`, in the order of «Все», live; none until they are read. */
export function useOpenTasksToStart(owner: string | null, today: string, opening: number) {
  const [tasks, setTasks] = useState<readonly OpenTask[]>([])
  useEffect(() => {
    if (owner === null) return
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchList(
          'all',
          today,
          (items) =>
            setTasks(
              items
                .filter(({ completed, skipped }) => !completed && !skipped)
                .map(({ id, title }) => ({ occurrence: id, title })),
            ),
          onError,
        ),
      () => {},
    )
  }, [owner, today, opening])
  return tasks
}
