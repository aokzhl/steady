import { useEffect, useMemo, useState } from 'react'
import { hasOpen } from '@steady/task-sync/subtask'
import { watchPeriod, type PeriodTasks, type TaskListItem } from '@/shared/api'
import type { useTaskSpace } from './task-space'

const inOrder = (a: TaskListItem, b: TaskListItem) =>
  (a.scheduledOn ?? '').localeCompare(b.scheduledOn ?? '') ||
  (a.plannedTime ?? 1440) - (b.plannedTime ?? 1440)

/**
 * The tasks of the calendar for the days from `from` to `through`, live, with what was requested of them,
 * as `useTaskSpace` has the ones of a list. The previous ones stay until the ones of a new period come,
 * so `items` may lack some of its days while `reading`.
 */
export function usePeriodTasks(
  scope: string,
  {
    opening,
    changesListed,
    withRequested,
  }: Pick<ReturnType<typeof useTaskSpace>, 'opening' | 'changesListed' | 'withRequested'>,
  { from, through }: { from: string; through: string },
  today: string,
) {
  const [read, setRead] = useState<{ from: string; tasks: PeriodTasks } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(
    () =>
      watchPeriod(scope, { from, through }, today, (tasks) => {
        setFailed(tasks === null)
        if (!tasks) return
        setRead({ from, tasks })
        changesListed()
      }),
    [scope, from, through, today, opening, changesListed],
  )
  const tasks = read?.tasks
  const items = useMemo((): PeriodTasks | null => {
    if (!tasks) return null
    const all = [...tasks.planned, ...tasks.undated, ...tasks.week]
    const shown = all.map(withRequested)
    // Nothing was requested: they are as they were read.
    if (shown.every((item, index) => item === all[index])) return tasks
    // A task that is being moved, or marked, is where it will be at once.
    const without = shown.filter((item) => item.scheduledOn === null && hasOpen(item))
    return {
      planned: shown.filter((item) => item.scheduledOn !== null).sort(inOrder),
      undated: without.filter((item) => !item.series),
      week: without.filter((item) => item.series),
    }
  }, [tasks, withRequested])
  return { items, reading: read?.from !== from, failed }
}
