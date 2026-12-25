import { beforeEach, describe, expect, test } from 'vitest'

import type { ListContext, ListFilter, SpaceSnapshot, TaskSpace } from '@steady/task-sync'
import { noFilter } from '@steady/task-sync/list-filter'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, itemsOf, ticking, when } from './tooling/watches.ts'

const { open, databaseOf } = testSpaces()
const today = '2026-12-23'

/** The titles «Выполненные» shows, or another list, with whether it goes on. */
async function pageOf(
  tasks: TaskSpace,
  most: number | undefined,
  { list = 'completed', filter = noFilter }: { list?: ListContext; filter?: ListFilter } = {},
) {
  const { list: rows, ...snapshot } = await when<SpaceSnapshot>((...on) =>
    tasks.watchSpace(
      { today, list: { list, filter, ...(most && { most }) }, period: null, occurrence: null },
      ...on,
    ),
  )
  const titles = rows!.map(({ id }) => {
    const { taskId } = snapshot.occurrences.find((one) => one.id === id)!
    return snapshot.tasks.find((one) => one.id === taskId)!.title
  })
  return { titles, hasMore: snapshot.hasMore }
}

describe.each(['guest', accountA])('«Выполненные» of %s in parts', (owner) => {
  let tasks: TaskSpace
  /** Marks a new task as done; the later one is higher in the list. */
  async function finish(title: string, more: Partial<Parameters<TaskSpace['createTask']>[0]> = {}) {
    const created = await tasks.createTask({ title, day: today, ...more })
    await tasks.setCompleted(created.id, true)
    return created
  }
  beforeEach(() => {
    tasks = open(owner, ticking('2026-12-20T09:00:00.000Z'))
  })

  test('has the last marked ones, and all of them once it is asked for more than there are', async () => {
    for (const title of ['1', '2', '3', '4', '5']) await finish(title)
    await tasks.createTask({ title: 'Открыта', day: today })
    expect(await pageOf(tasks, 2)).toEqual({ titles: ['5', '4'], hasMore: true })
    expect(await pageOf(tasks, 4)).toEqual({ titles: ['5', '4', '3', '2'], hasMore: true })
    expect(await pageOf(tasks, 5)).toEqual({ titles: ['5', '4', '3', '2', '1'], hasMore: false })
    expect(await pageOf(tasks, undefined)).toMatchObject({ hasMore: false })
    const all = (await itemsOf(tasks, today, 'completed')).map(({ title }) => title)
    expect((await pageOf(tasks, 100)).titles).toEqual(all)
  })

  test('counts the days of a series one by one', async () => {
    const series = await addSeries(tasks, 'Зарядка', {
      day: '2026-12-20',
      repeat: { kind: 'daily' },
    })
    await tasks.setCompleted(series.id, true)
    await finish('Между')
    const [next] = await itemsOf(tasks, today, 'today')
    await tasks.setCompleted(next!.id, true)
    expect(await pageOf(tasks, 2)).toEqual({ titles: ['Зарядка', 'Между'], hasMore: true })
    expect((await pageOf(tasks, 3)).titles).toEqual(['Зарядка', 'Между', 'Зарядка'])
  })

  test('goes back as far as its filter needs', async () => {
    const urgent = (await tasks.createLabel({ name: 'срочно' })).id
    const home = (await tasks.createProject({ name: 'Дом' })).id
    await finish('Давно', { labels: [urgent], project: home })
    await finish('Раньше', { labels: [urgent] })
    for (let index = 0; index < 12; index += 1) await finish('Другая ' + index)
    const labelled = { filter: { ...noFilter, labels: [urgent] } }
    expect(await pageOf(tasks, 1, labelled)).toEqual({ titles: ['Раньше'], hasMore: true })
    expect(await pageOf(tasks, 2, labelled)).toEqual({
      titles: ['Раньше', 'Давно'],
      hasMore: false,
    })
    const done = { list: { project: home }, filter: { ...noFilter, period: 'completed' } } as const
    expect(await pageOf(tasks, 1, done)).toEqual({ titles: ['Давно'], hasMore: false })
  })

  test('an archived project shows its open tasks whatever the period', async () => {
    const old = (await tasks.createProject({ name: 'Старый' })).id
    for (const title of ['1', '2']) await tasks.createTask({ title, day: today, project: old })
    await finish('Готова', { project: old })
    await finish('Другая')
    await tasks.archiveProject(old)
    const done = { list: { project: old }, filter: { ...noFilter, period: 'completed' } } as const
    expect(await pageOf(tasks, 1, done)).toEqual({ titles: ['1', '2'], hasMore: false })
  })

  test('another task opened beside the list does not read the list again', async () => {
    const urgent = (await tasks.createLabel({ name: 'срочно' })).id
    const [first, second] = [await finish('1', { labels: [urgent] }), await finish('2')]
    for (let index = 0; index < 20; index += 1) await finish('Другая ' + index)
    const reads: string[] = []
    const database = databaseOf(tasks)
    const readTransaction = database.readTransaction.bind(database)
    database.readTransaction = ((run: Parameters<typeof readTransaction>[0], ...more) =>
      readTransaction(
        (tx) => {
          const getAll = tx.getAll.bind(tx)
          tx.getAll = ((sql: string, params?: unknown[]) => {
            reads.push(sql)
            return getAll(sql, params)
          }) as typeof tx.getAll
          return run(tx)
        },
        ...more,
      )) as typeof database.readTransaction
    const filter = { ...noFilter, labels: [urgent] }
    const read = (occurrence: string) =>
      when<SpaceSnapshot>((...on) =>
        tasks.watchSpace(
          { today, list: { list: 'completed', filter, most: 1 }, period: null, occurrence },
          ...on,
        ),
      )
    await read(first.id)
    const lists = () => reads.splice(0).filter((sql) => sql.includes('completed_at >=')).length
    expect(lists()).toBeGreaterThan(0)
    await read(second.id)
    expect(lists()).toBe(0)
  })

  test('no other list is cut', async () => {
    for (const title of ['1', '2', '3']) await tasks.createTask({ title, day: today })
    expect(await pageOf(tasks, 1, { list: 'all' })).toMatchObject({
      ...{ titles: ['1', '2', '3'], hasMore: false },
    })
  })

  test('a mark taken back leaves its place to an older one', async () => {
    await finish('1')
    await finish('2')
    const last = await finish('3')
    expect((await pageOf(tasks, 2)).titles).toEqual(['3', '2'])
    await tasks.setCompleted(last.id, false)
    expect(await pageOf(tasks, 2)).toEqual({ titles: ['2', '1'], hasMore: false })
  })
})
