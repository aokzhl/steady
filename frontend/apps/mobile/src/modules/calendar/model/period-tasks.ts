import type { PeriodTasks } from '@steady/task-sync'
import { monthDays } from '@steady/task-sync/calendar'
import { replaceEqualDeep } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { watchSpace } from '@/modules/task-space'
import { useShownAgain } from '@/shared/lib/shown-again'

/**
 * How long a month waits, in ms, when the user goes on before the last one was read: with thousands of
 * tasks a month nobody stops at would keep the phone busy.
 */
const rest = 200

type Read = { month: string; today: string; tasks: PeriodTasks }

/** The new reading with the same objects for the tasks without a day that did not change, which many may be. */
const withSame = (read: Read | null, { undated, week, ...tasks }: PeriodTasks): PeriodTasks => ({
  ...tasks,
  undated: replaceEqualDeep(read?.tasks.undated, undated),
  week: replaceEqualDeep(read?.tasks.week, week),
})

/**
 * The tasks of the days of `month` (`YYYY-MM`) and the ones without a day in the space of `owner`, live
 * from its local file; each `opening` of the file is watched anew. Until another month is read, the
 * tasks stay those of the month before, see `month` of them.
 */
export function usePeriodTasks(owner: string, month: string, today: string, opening: number) {
  const [read, setRead] = useState<Read | null>(null)
  const [failed, setFailed] = useState(false)
  const { stale, renew } = useShownAgain()
  const reading = useRef(false)
  useEffect(() => {
    let stop = () => {}
    const days = monthDays(month)
    const start = () => {
      stop = watchSpace(
        owner,
        (space, onError) =>
          space.watchPeriod(
            { from: days[0]!, through: days.at(-1)! },
            today,
            (tasks) => {
              reading.current = false
              setRead((shown) => ({ month, today, tasks: withSame(shown, tasks) }))
              setFailed(false)
              renew()
            },
            onError,
          ),
        () => {
          reading.current = false
          setFailed(true)
        },
      )
    }
    const timer = reading.current ? setTimeout(start, rest) : null
    if (timer === null) start()
    reading.current = true
    return () => {
      if (timer !== null) clearTimeout(timer)
      stop()
    }
  }, [owner, month, today, opening, renew])
  return { read, failed, stale }
}
