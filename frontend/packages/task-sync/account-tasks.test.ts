import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { openAccountTasks, taskSchema, type TaskOccurrence } from '@steady/task-sync'

let dir: string
const opened: PowerSyncDatabase[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-task-sync-'))
})

afterEach(async () => {
  await Promise.all(opened.splice(0).map((db) => db.close()))
  await rm(dir, { recursive: true, force: true })
})

function database(accountId: string) {
  const db = new PowerSyncDatabase({
    schema: taskSchema,
    database: {
      dbFilename: accountId + '.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
  })
  opened.push(db)
  return db
}

// Stands in for rows that PowerSync applied from Focus.
async function arrive(
  db: PowerSyncDatabase,
  task: { id: string; title: string },
  occurrence: { id: string; day: string; completed?: boolean },
) {
  await db.writeTransaction(async (tx) => {
    await tx.execute('INSERT INTO tasks (id, owner_id, title) VALUES (?, ?, ?)', [
      task.id,
      'a',
      task.title,
    ])
    await tx.execute(
      'INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on, completed) VALUES (?, ?, ?, ?, ?)',
      [occurrence.id, task.id, 'a', occurrence.day, occurrence.completed ? 1 : 0],
    )
  })
}

function nextList(watch: (listener: (tasks: TaskOccurrence[]) => void) => () => void) {
  const lists: TaskOccurrence[][] = []
  const waiters: (() => void)[] = []
  const stop = watch((tasks) => {
    lists.push(tasks)
    waiters.splice(0).forEach((wake) => wake())
  })
  async function until(predicate: (tasks: TaskOccurrence[]) => boolean) {
    for (;;) {
      const found = lists.find(predicate)
      if (found) return found
      await new Promise<void>((resolve) => waiters.push(resolve))
    }
  }
  return { until, stop }
}

const account = {
  owner: 'a',
  endpoint: 'https://steady.test/sync',
  issueSyncToken: async () => null,
}

test('the day list shows that day occurrences with their task titles and updates live', async () => {
  const db = database('a')
  const tasks = openAccountTasks({ database: db, ...account })
  await arrive(db, { id: 't1', title: 'Позвонить врачу' }, { id: 'o1', day: '2026-12-10' })
  await arrive(db, { id: 't2', title: 'Завтрашнее дело' }, { id: 'o2', day: '2026-12-11' })

  const today = nextList((listener) => tasks.watchDay('2026-12-10', listener))
  expect(await today.until((list) => list.length > 0)).toEqual([
    { id: 'o1', taskId: 't1', title: 'Позвонить врачу', completed: false },
  ])

  await arrive(
    db,
    { id: 't3', title: 'Купить хлеб' },
    { id: 'o3', day: '2026-12-10', completed: true },
  )
  expect(await today.until((list) => list.length === 2)).toEqual([
    { id: 'o3', taskId: 't3', title: 'Купить хлеб', completed: true },
    { id: 'o1', taskId: 't1', title: 'Позвонить врачу', completed: false },
  ])
  today.stop()
  await tasks.close()
})

test('a reopened account file shows the tasks it received before, without a connection', async () => {
  const first = openAccountTasks({ database: database('a'), ...account })
  await arrive(opened[0], { id: 't1', title: 'Позвонить врачу' }, { id: 'o1', day: '2026-12-10' })
  await first.close()

  const reopened = openAccountTasks({ database: database('a'), ...account })
  const today = nextList((listener) => reopened.watchDay('2026-12-10', listener))
  expect(await today.until((list) => list.length > 0)).toEqual([
    { id: 'o1', taskId: 't1', title: 'Позвонить врачу', completed: false },
  ])
  today.stop()
  await reopened.close()
})
