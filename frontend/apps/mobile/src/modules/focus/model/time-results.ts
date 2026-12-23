import type { TimeResult, TimeResultsFilter } from '@steady/task-sync'
import { dayBounds, focusDay, lastResults, type FocusDay } from '@steady/task-sync/focus-day'
import { useEffect, useState } from 'react'
import { watchSpace } from '@/modules/task-space'
import { useShownAgain } from '@/shared/lib/shown-again'

/** How many results the details of a task show, as in the mockups. */
const historyLimit = 4

/** The last results of a task (`taskId`), the latest first, live; none until they are read. */
export function useTaskResults(owner: string, task: string, opening: number) {
  const [results, setResults] = useState<readonly TimeResult[]>([])
  useEffect(
    () =>
      watchSpace(
        owner,
        (space, onError) =>
          space.watchTimeResults({ task, limit: historyLimit }, setResults, onError),
        () => {},
      ),
    [owner, task, opening],
  )
  return results
}

/** What the time tools counted on the day `today` and their last results, live; null until it is read. */
export function useDayResults(owner: string, today: string, opening: number) {
  const [read, setRead] = useState<{ today: string; day: FocusDay } | null>(null)
  const [last, setLast] = useState<readonly TimeResult[] | null>(null)
  const [failed, setFailed] = useState(false)
  const { stale, renew } = useShownAgain()
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const watches: [TimeResultsFilter, (results: TimeResult[]) => void][] = [
      [
        dayBounds(today, zone),
        (results) => {
          setRead({ today, day: focusDay(results, today, zone) })
          renew()
        },
      ],
      [{ limit: lastResults }, setLast],
    ]
    return watchSpace(
      owner,
      (space, onError) => {
        const stops = watches.map(([filter, show]) =>
          space.watchTimeResults(
            filter,
            (results) => {
              show(results)
              setFailed(false)
            },
            onError,
          ),
        )
        return () => stops.forEach((stop) => stop())
      },
      () => setFailed(true),
    )
  }, [owner, today, opening, renew])
  return {
    // After midnight nothing is counted for the new day until it is read.
    day: read?.today === today ? read.day : null,
    last,
    failed,
    stale,
  }
}
