import { expect, test } from 'vitest'

import { hasOpenChildren, listQuery } from './service/delivery.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { itemsOf } from './tooling/watches.ts'

const { open, databaseOf } = testSpaces()

// Deleting a label of many tasks offline queues an entry for each of them. A list that looked at the
// whole queue for each row froze the window for seconds.
test('a list reads the upload queue once, whatever number of rows it has', async () => {
  const database = databaseOf(open(accountA))
  await database.waitForReady()
  const plan = await database.getAll<{ detail: string }>(
    'EXPLAIN QUERY PLAN ' + listQuery(`i.completed = 0 OR ${hasOpenChildren}`, 'i.id'),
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

// A series marked every day for years: a list of other days finds its rows by the index, so it takes
// no longer than in the first week.
test.each(['guest', accountA])(
  'the done days of a series are not read for Today of %s',
  async (owner) => {
    const tasks = open(owner)
    const database = databaseOf(tasks)
    await database.waitForReady()
    const queries: [string, unknown[]][] = []
    const resolveTables = database.resolveTables.bind(database)
    database.resolveTables = (query, params) => {
      queries.push([query, params ?? []])
      return resolveTables(query, params)
    }
    await itemsOf(tasks, '2026-12-23', 'today')
    const [query, params] = queries.find(([each]) => each.includes('source_on BETWEEN'))!
    const plan = await database.getAll<{ detail: string }>('EXPLAIN QUERY PLAN ' + query, params)
    const steps = plan
      .map(({ detail }) => detail)
      .filter((step) => step.includes('task_occurrences'))
    expect(steps.join('\n')).toMatch(/task_occurrences__source/)
    // The done days, which only «Выполненные» asks for, are found by the moment of the mark.
    const parts = query.match(/WHERE \? AND completed_at (>= \?|IS NULL) AND completed = 1/g)!
    expect(parts).toHaveLength(2)
    expect(steps.join('\n')).toMatch(/task_occurrences__done \(<expr>>\?\)/)
    // Nor are the marks of its subtasks, whose rows have no day either.
    expect(steps.join('\n')).toMatch(/task_occurrences__own/)
    expect(steps.filter((step) => step.startsWith('SCAN'))).toEqual([])
  },
)
