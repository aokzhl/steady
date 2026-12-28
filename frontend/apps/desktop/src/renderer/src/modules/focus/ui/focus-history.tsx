import { useEffect, useState } from 'react'
import { activeTimeLabel, timeToolName } from '@steady/task-sync/time-results'
import { watchTimeResults, type TimeResult } from '@/shared/api'
import { ResultDeliveryNote } from './result-delivery'

/** The most results the details show, the last ones, as in the design. */
const limit = 4

type FocusHistoryProps = {
  scope: string
  /** The id of the task: a repeating one has the results of all its occurrences together. */
  task: string
  /** A new opening of the space watches them anew. */
  opening: number
}

/** «История фокуса» of a task: what the time tools counted, live, the last ones first. */
export const FocusHistory = ({ scope, task, opening }: FocusHistoryProps) => {
  const [results, setResults] = useState<TimeResult[]>([])
  useEffect(
    () => watchTimeResults(scope, { task, limit }, (read) => read && setResults(read)),
    [scope, task, opening],
  )
  if (results.length === 0) return null
  return (
    <section aria-label="История фокуса" className="detail-section focus-history">
      <h3>История фокуса</h3>
      <ul>
        {results.map((result) => (
          <li key={result.id}>
            <span>
              {timeToolName(result.tool)}
              <ResultDeliveryNote delivery={result.delivery} />
            </span>
            <span>{activeTimeLabel(result)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
