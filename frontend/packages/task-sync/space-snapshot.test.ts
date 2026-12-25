import { beforeEach, describe, expect, test } from 'vitest'

import type {
  ListContext,
  ListFilter,
  ListedRecord,
  SpaceRequest,
  SpaceSnapshot,
  TaskListItem,
  TaskSpace,
} from '@steady/task-sync'
import { noFilter } from '@steady/task-sync/list-filter'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import {
  addSeries,
  countsOf,
  detailsOf,
  itemsOf,
  calendarOf,
  ticking,
  when,
} from './tooling/watches.ts'

const { open, databaseOf } = testSpaces()
// A Wednesday.
const today = '2026-12-23'
const period = { from: '2026-11-30', through: '2027-01-10' }
const nothing: SpaceRequest = { today, list: null, period: null, occurrence: null }

const snapshotOf = (tasks: TaskSpace, request: Partial<SpaceRequest>) =>
  when<SpaceSnapshot>((...on) => tasks.watchSpace({ ...nothing, ...request }, ...on))

/** The items the places of a snapshot stand for, as the lists have them. */
function itemsFrom(snapshot: SpaceSnapshot, places: readonly ListedRecord[]): TaskListItem[] {
  return places.map(({ id, children, ...place }) => {
    const occurrence = snapshot.occurrences.find((record) => record.id === id)!
    const task = snapshot.tasks.find((record) => record.id === occurrence.taskId)!
    const project = snapshot.projects.find((record) => record.id === task.projectId)
    const labels = snapshot.labels.filter((record) => task.labelIds.includes(record.id))
    return {
      ...occurrence,
      ...place,
      title: task.title,
      priority: task.priority,
      project: project
        ? {
            id: project.id,
            name: project.name,
            color: project.color,
            archived: project.archived,
            createdAt: project.createdAt,
          }
        : null,
      labels: labels.map(({ id: label, name, color, createdAt }) => ({
        id: label,
        name,
        color,
        createdAt,
      })),
      children: itemsFrom(snapshot, children),
    }
  })
}

describe.each(['guest', accountA])('the snapshot of %s', (owner) => {
  let tasks: TaskSpace
  /** The occurrences of the tasks by their titles. */
  let ids: Record<string, string>
  let home: string
  let urgent: string

  // Every kind of a task there is, so that nothing of an item is lost on its way through the records.
  beforeEach(async () => {
    tasks = open(owner, ticking('2026-12-20T09:00:00.000Z'))
    ids = {}
    home = (await tasks.createProject({ name: 'Дом', color: 'teal' })).id
    const old = (await tasks.createProject({ name: 'Старый' })).id
    urgent = (await tasks.createLabel({ name: 'срочно' })).id
    const quiet = (await tasks.createLabel({ name: 'потом' })).id
    const add = async (
      title: string,
      more: Partial<Parameters<TaskSpace['createTask']>[0]> = {},
    ) => {
      const created = await tasks.createTask({ title, day: today, ...more })
      ids[title] = created.id
      return created
    }
    await add('Без дня', { day: null })
    await add('Просрочена', { day: '2026-12-20', labels: [urgent, quiet] })
    const big = await add('Уборка', { project: home, labels: [quiet] })
    const dust = await tasks.addChild(big.taskId, { title: 'Пыль' })
    const floor = await tasks.addChild(big.taskId, { title: 'Пол' })
    await tasks.setTaskLabel(floor.taskId, urgent, true)
    await tasks.setCompleted(dust.id, true)
    const done = await add('Готова', { project: home })
    await tasks.setCompleted(done.id, true)
    await tasks.setPriority((await add('Важная')).taskId, 'high')
    await tasks.deleteTask((await add('Удалена')).taskId)
    await add('В архиве', { project: old })
    await tasks.archiveProject(old)
    const daily = await addSeries(tasks, 'Зарядка', {
      day: '2026-12-21',
      repeat: { kind: 'daily' },
    })
    await tasks.addChild(daily.taskId, { title: 'Разминка' })
    await tasks.setCompleted(daily.id, true)
    ids['Зарядка'] = daily.id
    await addSeries(tasks, 'Уроки', { day: '2026-12-21', repeat: { kind: 'weekly' } })
    // The account finds out by itself that it has no session: until then two reads may tell another delivery.
    if (owner !== 'guest')
      await expect
        .poll(
          async () => (await itemsOf(tasks, today, 'all')).map(({ delivery }) => delivery.state),
          { timeout: 15_000 },
        )
        .not.toContain('pending')
  })

  const shared = ['all', 'today', 'tomorrow', 'next7', 'inbox', 'completed', 'deleted'] as const
  test('has every list as its own watch', async () => {
    const lists: [ListContext, ListFilter][] = [
      ...shared.map((list): [ListContext, ListFilter] => [list, noFilter]),
      ['all', { ...noFilter, labels: [urgent] }],
      [{ project: home }, noFilter],
      [{ project: home }, { ...noFilter, period: 'completed' }],
      [{ label: urgent }, noFilter],
    ]
    for (const [list, filter] of lists) {
      const snapshot = await snapshotOf(tasks, { list: { list, filter } })
      const expected = await itemsOf(tasks, today, list, filter)
      expect(itemsFrom(snapshot, snapshot.list!), JSON.stringify([list, filter])).toEqual(expected)
    }
  })

  test('has the calendar as its own watch', async () => {
    const snapshot = await snapshotOf(tasks, { period })
    const expected = await calendarOf(tasks, period.from, period.through, today)
    expect(expected.planned.length).toBeGreaterThan(20)
    for (const group of ['planned', 'undated', 'week'] as const)
      expect(itemsFrom(snapshot, snapshot.calendar![group])).toEqual(expected[group])
  })

  test('has the projects, the labels, the counts and whether it is empty', async () => {
    const snapshot = await snapshotOf(tasks, {})
    expect(snapshot).toMatchObject({ list: null, calendar: null, details: null, empty: false })
    expect([snapshot.tasks, snapshot.occurrences]).toEqual([[], []])
    expect(snapshot.projects).toEqual(await when((...on) => tasks.watchProjects({}, ...on)))
    expect(snapshot.labels).toEqual(await when((...on) => tasks.watchLabels(...on)))
    expect(snapshot.counts).toEqual(await countsOf(tasks, today))
  })

  test('has the details with the subtasks, also of a day without a row', async () => {
    const tomorrow = (await itemsOf(tasks, today, 'tomorrow')).find(
      ({ title }) => title === 'Зарядка',
    )!
    for (const occurrence of [ids['Уборка']!, ids['Зарядка']!, tomorrow.id]) {
      const snapshot = await snapshotOf(tasks, { occurrence })
      const { note, pomodoroPlan, parentPlan, deliveries, revisions, ...shown } = (await detailsOf(
        tasks,
        occurrence,
      ))!
      expect(snapshot.details).toMatchObject({
        ...{ id: occurrence, note, pomodoroPlan, parentPlan, deliveries, revisions },
      })
      const subtasks = itemsFrom(snapshot, snapshot.details!.subtasks)
      expect(subtasks.map(({ title, completed }) => [title, completed])).toEqual(
        shown.children.map(({ title, completed }) => [title, completed]),
      )
      expect(subtasks.length).toBeGreaterThan(0)
      expect(snapshot.occurrences.map(({ id }) => id)).toContain(occurrence)
    }
    const { details } = await snapshotOf(tasks, { occurrence: 'нет такой' })
    expect(details).toBeNull()
  })

  test('has a task of several places once', async () => {
    const list = { list: 'all', filter: noFilter } as const
    const snapshot = await snapshotOf(tasks, { list, period, occurrence: ids['Уборка']! })
    for (const records of [snapshot.tasks, snapshot.occurrences]) {
      const all = records.map(({ id }) => id)
      expect(new Set(all).size).toBe(all.length)
    }
    // A series is one task, however many of its days the calendar shows.
    const exercise = snapshot.occurrences.filter(({ id }) => id === ids['Зарядка'])
    const days = snapshot.occurrences.filter(({ taskId }) => taskId === exercise[0]!.taskId)
    expect(days.length).toBeGreaterThan(15)
    expect(snapshot.tasks.filter(({ title }) => title === 'Зарядка')).toHaveLength(1)
  })

  test('another task opened beside a list never brings back what has just changed', async () => {
    const list = { list: { project: home }, filter: noFilter }
    const titleIn = ({ tasks: read }: SpaceSnapshot) =>
      read.find(({ title }) => title.startsWith('Уборка'))?.title
    const cleaning = (await itemsOf(tasks, today, list.list)).find(
      ({ title }) => title === 'Уборка',
    )!
    for (const [name, opened] of [
      ['Уборка дома', cleaning.id],
      ['Уборка дачи', ids['Важная']!],
      ['Уборка', cleaning.id],
    ] as const) {
      await tasks.renameTask(cleaning.taskId, name)
      // At once, without the pause a change waits for before it is told.
      expect(titleIn(await snapshotOf(tasks, { list, occurrence: opened }))).toBe(name)
    }
  })

  test('a change in the middle of a read is not forgotten', async () => {
    const database = databaseOf(tasks)
    const read = database.readTransaction.bind(database)
    let between: (() => Promise<unknown>) | null = () =>
      tasks.createTask({ title: 'Посреди чтения', day: null })
    // The first query of the snapshot has been answered, and the other ones still read the file as it was.
    database.readTransaction = (callback, options) =>
      read(
        (tx) =>
          callback(
            Object.assign(Object.create(tx) as typeof tx, {
              async getAll<T>(query: string, params?: unknown[]) {
                const rows = await tx.getAll<T>(query, params)
                const change = between
                between = null
                await change?.()
                return rows
              },
            }),
          ),
        options,
      )
    let last: SpaceSnapshot | undefined
    const stop = tasks.watchSpace(
      { ...nothing, list: { list: 'inbox', filter: noFilter } },
      (snapshot) => (last = snapshot),
    )
    await expect.poll(() => last?.tasks.map(({ title }) => title)).toContain('Посреди чтения')
    stop()
  })

  test('comes anew with each change, whatever changed', async () => {
    const snapshots: SpaceSnapshot[] = []
    const stop = tasks.watchSpace(
      { ...nothing, list: { list: { project: home }, filter: noFilter } },
      (snapshot) => snapshots.push(snapshot),
    )
    const last = () => snapshots.at(-1)
    await expect.poll(last).toBeDefined()
    await tasks.renameProject(home, 'Быт')
    await expect.poll(() => last()?.projects[0]?.name).toBe('Быт')
    await tasks.createTask({ title: 'Ещё одна', day: null, project: home })
    await expect.poll(() => last()?.tasks.map(({ title }) => title)).toContain('Ещё одна')
    stop()
    const before = snapshots.length
    await tasks.createTask({ title: 'После', day: null, project: home })
    await countsOf(tasks, today)
    expect(snapshots).toHaveLength(before)
  })
})

test('a period that is too long and an unknown list are refused', () => {
  const tasks = open('guest')
  const watch = (request: Partial<SpaceRequest>) =>
    tasks.watchSpace({ ...nothing, ...request }, () => {})
  expect(() => watch({ period: { from: '2026-01-01', through: '2026-12-31' } })).toThrow('Период')
  expect(() => watch({ list: { list: 'none' as 'all', filter: noFilter } })).toThrow('список')
  expect(() => watch({ today: 'сегодня' })).toThrow('Дата')
})
