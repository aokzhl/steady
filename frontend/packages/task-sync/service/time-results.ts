import type { Transaction } from '@powersync/common'

import { tableSpec } from '../model/task-tables.ts'
import {
  storedResult,
  type FinishedSession,
  type TimeResultsFilter,
} from '../model/time-results.ts'
import type { ChangeWriter } from './task-space.ts'

const columns = Object.keys(tableSpec('time_tool_results').columns)

/** Selects the results of the guest, which nobody gets or refuses. */
export const guestResults = `SELECT id, ${columns.join(', ')}, NULL AS refused, NULL AS queued
  FROM time_tool_results`

/**
 * Selects the results of an account with why Focus refused them and whether they wait in the queue. The next checkpoint takes a refused
 * one from the synced table, and its kept copy goes on standing for it.
 */
export const accountResults = `SELECT r.id, ${columns.map((name) => 'r.' + name).join(', ')},
    (SELECT u.reason FROM unaccepted_changes u
      WHERE u.row_table = 'time_tool_results' AND u.row_id = r.id) AS refused,
    r.id IN (SELECT json_extract(data, '$.id') FROM ps_crud) AS queued
  FROM time_tool_results r
  UNION ALL
  SELECT u.row_id, ${columns.map((name) => `json_extract(u.local_values, '$.${name}')`).join(', ')}, u.reason, 0
  FROM unaccepted_changes u
  WHERE u.row_table = 'time_tool_results'
    AND NOT EXISTS (SELECT 1 FROM time_tool_results r WHERE r.id = u.row_id)`

/** Counts the results in the upload queue, `waiting`, and the ones Focus refused, `refused`. */
export const accountQueue = `SELECT
    (SELECT count(*) FROM ps_crud WHERE json_extract(data, '$.type') = 'time_tool_results') AS waiting,
    (SELECT count(*) FROM unaccepted_changes WHERE row_table = 'time_tool_results') AS refused`

/** The query of the results of `filter`, the last ones first. */
export function resultsQuery(
  results: string,
  { task, from, until, limit }: TimeResultsFilter,
): [query: string, params: unknown[]] {
  const conditions: [string, string][] = []
  if (task !== undefined) conditions.push(['task_id = ?', task])
  // Moments are compared as text, and PowerSync gives them with microseconds: without its `Z` a bound
  // goes before both forms of the same moment.
  if (from !== undefined) conditions.push(['ended_at > ?', isoMoment(from)])
  if (until !== undefined) conditions.push(['started_at < ?', isoMoment(until).slice(0, -1)])
  const where = conditions.map(([condition]) => condition).join(' AND ') || '1'
  return [
    `SELECT * FROM (${results}) WHERE ${where} ORDER BY ended_at DESC, started_at DESC, id${
      limit === undefined ? '' : ' LIMIT ?'
    }`,
    [...conditions.map(([, param]) => param), ...(limit === undefined ? [] : [limit])],
  ]
}

const isoMoment = (moment: string) => new Date(moment).toISOString()

/**
 * Writes the result of a finished session inside the transaction that ends it. An account also queues it
 * for Focus with the same write. The occurrence it is of has to have its row by then: Focus finally
 * refuses the result of one it does not know.
 */
export async function insertResult(
  tx: Transaction,
  writer: Pick<ChangeWriter, 'insert'>,
  owner: string | null,
  result: FinishedSession,
) {
  await writer.insert(tx, 'time_tool_results', {
    id: result.session,
    owner_id: owner,
    ...storedResult(result),
  })
}
