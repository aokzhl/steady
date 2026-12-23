import { expect, test } from 'vitest'

import { listQuery } from './service/delivery.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'

const { open, databaseOf } = testSpaces()

// Deleting a label of many tasks offline queues an entry for each of them. A list that looked at the
// whole queue for each row froze the window for seconds.
test('a list reads the upload queue once, whatever number of rows it has', async () => {
  const database = databaseOf(open(accountA))
  await database.waitForReady()
  const plan = await database.getAll<{ detail: string }>(
    'EXPLAIN QUERY PLAN ' + listQuery('i.completed = 0', 'i.id'),
  )
  const steps = plan.map(({ detail }) => detail)
  expect(steps).toContain('MATERIALIZE queue')
  expect(steps.filter((step) => step.includes('ps_crud'))).toHaveLength(1)
})
