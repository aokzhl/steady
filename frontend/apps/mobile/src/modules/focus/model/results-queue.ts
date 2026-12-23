import type { ResultsQueue } from '@steady/task-sync'
import { useEffect, useState } from 'react'
import { tasksFor, watchSpace } from '@/modules/task-space'

/** What the results of `owner` wait for, live; null until it is read. A guest has none that wait. */
export function useResultsQueue(owner: string, opening: number): ResultsQueue | null {
  const [read, setRead] = useState<{ owner: string; queue: ResultsQueue } | null>(null)
  useEffect(
    () =>
      watchSpace(
        owner,
        (space, onError) => space.watchResultsQueue((queue) => setRead({ owner, queue }), onError),
        () => {},
      ),
    [owner, opening],
  )
  return read?.owner === owner ? read.queue : null
}

/** «Повторить»: tries to send them at once and waits for nothing. */
export function sendResults(owner: string) {
  try {
    tasksFor(owner).sendNow()
  } catch (error) {
    // The space was closed under the finger.
    console.error('Steady results', error)
  }
}
