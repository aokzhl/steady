import type { TimeResult } from '@steady/task-sync'
import { useEffect, useState } from 'react'
import { watchSpace } from '@/modules/task-space'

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
