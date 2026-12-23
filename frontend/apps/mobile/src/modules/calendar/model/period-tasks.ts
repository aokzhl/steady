import type { PeriodTasks } from '@steady/task-sync'
import { monthDays } from '@steady/task-sync/calendar'
import { useEffect, useState } from 'react'
import { watchSpace } from '@/modules/task-space'

/**
 * The tasks of the days of `month` (`YYYY-MM`) and the ones without a day in the space of `owner`, live
 * from its local file; each `opening` of the file is watched anew. Until another month is read, the
 * tasks stay those of the month before, see `month` of them.
 */
export function usePeriodTasks(owner: string, month: string, today: string, opening: number) {
  const [read, setRead] = useState<{ month: string; today: string; tasks: PeriodTasks } | null>(
    null,
  )
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const days = monthDays(month)
    return watchSpace(
      owner,
      (space, onError) =>
        space.watchPeriod(
          { from: days[0]!, through: days.at(-1)! },
          today,
          (tasks) => {
            setRead({ month, today, tasks })
            setFailed(false)
          },
          onError,
        ),
      () => setFailed(true),
    )
  }, [owner, month, today, opening])
  return { read, failed }
}
