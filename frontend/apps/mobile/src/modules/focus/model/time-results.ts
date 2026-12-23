import type { TimeResult, TimeResultsFilter } from '@steady/task-sync'
import { dayBounds, focusDay, lastResults } from '@steady/task-sync/focus-day'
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

/** The results of `filter`, live; null until they are read. `failed` tells that they cannot be. */
function useResults(owner: string, { from, until, limit }: TimeResultsFilter, opening: number) {
  const [results, setResults] = useState<readonly TimeResult[] | null>(null)
  const [failed, setFailed] = useState(false)
  const { stale, renew } = useShownAgain()
  useEffect(
    () =>
      watchSpace(
        owner,
        (space, onError) =>
          space.watchTimeResults(
            { from, until, limit },
            (read) => {
              setResults(read)
              setFailed(false)
              renew()
            },
            onError,
          ),
        () => setFailed(true),
      ),
    [owner, from, until, limit, opening, renew],
  )
  return { results, failed, stale }
}

/** What the time tools counted on the day `today` and their last results, live; null until it is read. */
export function useDayResults(owner: string, today: string, opening: number) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const ofDay = useResults(owner, dayBounds(today, zone), opening)
  const last = useResults(owner, { limit: lastResults }, opening)
  return {
    day: ofDay.results && focusDay(ofDay.results, today, zone),
    last: last.results,
    // Each is told by itself: the one that is read says nothing of the other.
    failed: ofDay.failed || last.failed,
    stale: ofDay.stale || last.stale,
  }
}
