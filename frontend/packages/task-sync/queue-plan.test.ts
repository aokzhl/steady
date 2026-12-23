import { expect, test } from 'vitest'

import { listQuery, withOpenChildren } from './service/delivery.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'

const { open, databaseOf } = testSpaces()

// Deleting a label of many tasks offline queues an entry for each of them. A list that looked at the
// whole queue for each row froze the window for seconds.
test('a list reads the upload queue once, whatever number of rows it has', async () => {
  const database = databaseOf(open(accountA))
  await database.waitForReady()
  const plan = await database.getAll<{ detail: string }>(
    'EXPLAIN QUERY PLAN ' + listQuery(`i.completed = 0 OR i.id IN (${withOpenChildren})`, 'i.id'),
  )
  const steps = plan.map(({ detail }) => detail)
  expect(steps).toContain('MATERIALIZE queue')
  expect(steps.filter((step) => step.includes('ps_crud'))).toHaveLength(1)
})

// Thousands of tasks with subtasks: neither the ones of a list nor the parents are looked for in all of
// the occurrences for each row.
test('subtasks and the parents with open ones are found by their index', async () => {
  const database = databaseOf(open(accountA))
  await database.waitForReady()
  const plan = await database.getAll<{ detail: string }>(
    'EXPLAIN QUERY PLAN ' +
      listQuery('i.parent_occurrence_id IN (SELECT value FROM json_each(?))', 'i.id'),
    ['[]'],
  )
  expect(plan.map(({ detail }) => detail).join('\n')).toMatch(/task_occurrences__parent/)
})
