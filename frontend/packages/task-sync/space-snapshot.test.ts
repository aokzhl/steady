import { beforeEach, describe, expect, test } from 'vitest'

import type {
  ListContext,
  ListFilter,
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
  itemsFrom,
  itemsOf,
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

/**
 * The items of a list as lines, with all it tells of them but the ids: «Уборка · 2026-12-23 · Дом · #потом
 * · 1/2», then «› Пыль ✓ · …» for each subtask.
 */
const linesOf = (items: readonly TaskListItem[]): string[] =>
  items.flatMap((item) => [
    [
      item.title + (item.completed ? ' ✓' : ''),
      item.scheduledOn ?? (item.series ? `${item.series.period} ${item.series.on}` : 'без даты'),
      item.plannedTime !== null && item.plannedTime + ' мин',
      item.scheduledOn !== null && item.series?.period,
      item.priority,
      item.project && item.project.name + (item.project.archived ? ' (архив)' : ''),
      ...item.labels.map(({ name }) => '#' + name),
      item.progress && `${item.progress.done}/${item.progress.total}`,
      item.group.kind === 'overdue' && 'просрочена',
      item.deletedAt && 'удалена',
      item.contextOnly && 'ради подзадачи',
      item.keptForChildren && 'осталась с подзадачей',
    ]
      .filter(Boolean)
      .join(' · '),
    ...linesOf(item.children).map((line) => '› ' + line),
  ])

describe.each(['guest', accountA])('the snapshot of %s', (owner) => {
  // Without a session the changes of the account wait for a sign-in.
  const state = owner === 'guest' ? 'local' : 'signInRequired'
  let tasks: TaskSpace
  /** The occurrences of the tasks by their titles. */
  let ids: Record<string, string>
  let home: string
  let old: string
  let urgent: string
  let quiet: string

  // Every kind of a task there is, so that nothing of an item is lost on its way through the records.
  beforeEach(async () => {
    tasks = open(owner, ticking('2026-12-20T09:00:00.000Z'))
    ids = {}
    home = (await tasks.createProject({ name: 'Дом', color: 'teal' })).id
    old = (await tasks.createProject({ name: 'Старый' })).id
    urgent = (await tasks.createLabel({ name: 'срочно' })).id
    quiet = (await tasks.createLabel({ name: 'потом' })).id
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
    await tasks.setPlannedTime((await add('Звонок', { day: '2026-12-24' })).id, 600)
    const report = await add('Отчёт', { project: home })
    await tasks.addChild(report.taskId, { title: 'Выводы' })
    await tasks.setCompleted(report.id, true)
    await tasks.archiveProject(old)
    const daily = await addSeries(tasks, 'Зарядка', {
      day: '2026-12-21',
      repeat: { kind: 'daily' },
    })
    await tasks.addChild(daily.taskId, { title: 'Разминка' })
    await tasks.setCompleted(daily.id, true)
    ids['Зарядка'] = daily.id
    await addSeries(tasks, 'Уроки', { day: '2026-12-21', repeat: { kind: 'weekly' } })
    // The account finds out by itself that it has no session: until then a delivery may be told as pending.
    if (owner !== 'guest')
      await expect
        .poll(
          async () => (await itemsOf(tasks, today, 'all')).map(({ delivery }) => delivery.state),
          { timeout: 15_000 },
        )
        .not.toContain('pending')
  })

  const cleaning = [
    'Уборка · 2026-12-23 · Дом · #потом · 1/2',
    '› Пыль ✓ · 2026-12-23 · Дом',
    '› Пол · 2026-12-23 · Дом · #срочно',
  ]
  /** «Зарядка» of a day with its subtask, done or not. */
  const exerciseOn = (day: string, mark = '') => [
    `Зарядка${mark} · ${day} · day · 0/1`,
    `› Разминка · ${day} · day`,
  ]
  const keptReport = [
    'Отчёт ✓ · 2026-12-23 · Дом · 0/1 · осталась с подзадачей',
    '› Выводы · 2026-12-23 · Дом',
  ]
  const report = ['Отчёт ✓ · 2026-12-23 · Дом · 0/1', '› Выводы · 2026-12-23 · Дом']
  const call = 'Звонок · 2026-12-24 · 600 мин'
  const lessons = 'Уроки · week 2026-12-21'
  const ofUrgent = [
    'Просрочена · 2026-12-20 · #срочно · #потом',
    'Уборка · 2026-12-23 · Дом · #потом · 1/2 · ради подзадачи',
    '› Пол · 2026-12-23 · Дом · #срочно',
  ]

  const everything = [
    'Просрочена · 2026-12-20 · #срочно · #потом',
    ...cleaning,
    'Важная · 2026-12-23 · high',
    ...keptReport,
    ...exerciseOn(today),
    ...[call, lessons, 'Без дня · без даты'],
  ]

  test('has the items of every list in order, with all a list tells of them', async () => {
    const lists: [ListContext, ListFilter, string[]][] = [
      ['all', noFilter, everything],
      [
        'today',
        noFilter,
        [
          'Просрочена · 2026-12-20 · #срочно · #потом · просрочена',
          ...cleaning,
          'Готова ✓ · 2026-12-23 · Дом',
          'Важная · 2026-12-23 · high',
          ...report,
          ...exerciseOn(today),
          lessons,
        ],
      ],
      ['tomorrow', noFilter, [call, ...exerciseOn('2026-12-24')]],
      [
        'next7',
        noFilter,
        [
          ...cleaning,
          'Готова ✓ · 2026-12-23 · Дом',
          'Важная · 2026-12-23 · high',
          ...report,
          ...exerciseOn(today),
          call,
        ],
      ],
      [
        'inbox',
        noFilter,
        [
          'Просрочена · 2026-12-20 · #срочно · #потом',
          'Важная · 2026-12-23 · high',
          ...exerciseOn(today),
          ...[call, lessons, 'Без дня · без даты'],
        ],
      ],
      ['completed', noFilter, [...exerciseOn('2026-12-21', ' ✓'), 'Готова ✓ · 2026-12-23 · Дом']],
      ['deleted', noFilter, ['Удалена · 2026-12-23 · удалена']],
      ['all', { ...noFilter, labels: [urgent] }, ofUrgent],
      [{ project: home }, noFilter, [...cleaning, ...keptReport]],
      [{ project: home }, { ...noFilter, period: 'completed' }, ['Готова ✓ · 2026-12-23 · Дом']],
      [{ project: old }, noFilter, ['В архиве · 2026-12-23 · Старый (архив)']],
      [{ label: urgent }, noFilter, ofUrgent],
    ]
    for (const [list, filter, expected] of lists) {
      const snapshot = await snapshotOf(tasks, { list: { list, filter } })
      const items = itemsFrom(snapshot, snapshot.list!)
      expect(linesOf(items), JSON.stringify([list, filter])).toEqual(expected)
      expect(snapshot).toMatchObject({ calendar: null, details: null, hasMore: false })
    }
  })

  test('the open tasks can be followed without the rest of it', async () => {
    const seen: string[][] = []
    const stop = tasks.watchOpenTasks(today, (items) => seen.push(linesOf(items)))
    await expect.poll(() => seen.at(-1)).toEqual(everything)
    await tasks.setCompleted(ids['Важная']!, true)
    await expect
      .poll(() => seen.at(-1))
      .toEqual(everything.filter((line) => !line.startsWith('Важная')))
    stop()
    const before = seen.length
    await tasks.createTask({ title: 'После', day: null })
    await countsOf(tasks, today)
    expect(seen).toHaveLength(before)
  })

  test('has every field of a task, of its subtask and of a day of a series', async () => {
    const snapshot = await snapshotOf(tasks, { list: { list: 'today', filter: noFilter } })
    const items = itemsFrom(snapshot, snapshot.list!)
    const project = {
      ...{ id: home, name: 'Дом', color: 'teal', archived: false },
      createdAt: '2026-12-20T09:00:00.400Z',
    }
    const label = { id: quiet, name: 'потом', color: null, createdAt: '2026-12-20T09:00:00.700Z' }
    const task = {
      ...{ id: ids['Уборка'], taskId: expect.any(String), title: 'Уборка', priority: null },
      ...{ project, labels: [label], completed: false, completedAt: null, skipped: false },
      ...{ scheduledOn: today, plannedTime: null, deletedAt: null, delivery: { state } },
      ...{ series: null, ended: null, parent: null, progress: { done: 1, total: 2 } },
      ...{ group: { kind: 'project', project: home }, contextOnly: false, keptForChildren: false },
    }
    const found = items.find(({ title }) => title === 'Уборка')!
    const parent = {
      ...{ id: found.id, taskId: found.taskId, title: 'Уборка' },
      ...{ completed: false, deletedAt: null },
    }
    const subtask = { ...task, id: expect.any(String), labels: [], parent, progress: null }
    const moment = expect.stringMatching(/^2026-12-20T09:00:.*Z$/)
    expect(found).toEqual({
      ...task,
      children: [
        { ...subtask, title: 'Пыль', completed: true, completedAt: moment, children: [] },
        {
          ...subtask,
          title: 'Пол',
          labels: [{ ...label, id: urgent, name: 'срочно', createdAt: '2026-12-20T09:00:00.600Z' }],
          children: [],
        },
      ],
    })
    expect(items.find(({ title }) => title === 'Зарядка')).toMatchObject({
      ...{ priority: null, project: null, labels: [], completed: false, delivery: { state } },
      ...{ scheduledOn: today, group: { kind: 'project', project: null } },
      series: {
        period: 'day',
        on: today,
        rule: [{ from: '2026-12-21', repeat: { kind: 'daily' }, time: null }],
      },
    })
  })

  test('has the groups of the calendar', async () => {
    const snapshot = await snapshotOf(tasks, { period })
    const { planned, undated, week } = snapshot.calendar!
    const later = Array.from({ length: 17 }, (_, index) =>
      new Date(Date.UTC(2026, 11, 25 + index)).toISOString().slice(0, 10),
    )
    expect(later.at(-1)).toBe(period.through)
    expect(linesOf(itemsFrom(snapshot, planned))).toEqual([
      'Просрочена · 2026-12-20 · #срочно · #потом',
      ...exerciseOn('2026-12-21', ' ✓'),
      ...exerciseOn('2026-12-22'),
      ...cleaning,
      'Готова ✓ · 2026-12-23 · Дом',
      'Важная · 2026-12-23 · high',
      ...report,
      ...exerciseOn(today),
      call,
      ...exerciseOn('2026-12-24'),
      ...later.flatMap((day) => exerciseOn(day)),
    ])
    expect(linesOf(itemsFrom(snapshot, undated))).toEqual(['Без дня · без даты'])
    expect(linesOf(itemsFrom(snapshot, week))).toEqual([lessons])
  })

  test('has the projects, the labels, the counts and whether it is empty', async () => {
    const snapshot = await snapshotOf(tasks, {})
    expect(snapshot).toMatchObject({ list: null, calendar: null, details: null, empty: false })
    expect([snapshot.tasks, snapshot.occurrences]).toEqual([[], []])
    const kept = { delivery: { state }, revisions: { name: 1 } }
    expect(snapshot.projects).toEqual([
      {
        ...{ id: home, name: 'Дом', color: 'teal', archived: false, open: 1, ...kept },
        createdAt: '2026-12-20T09:00:00.400Z',
      },
      // Its open task counts, though no shared list has it.
      {
        ...{ id: old, name: 'Старый', color: null, archived: true, open: 1, ...kept },
        createdAt: '2026-12-20T09:00:00.500Z',
      },
    ])
    expect(snapshot.labels).toEqual([
      {
        ...{ id: urgent, name: 'срочно', color: null, ...kept },
        createdAt: '2026-12-20T09:00:00.600Z',
      },
      {
        ...{ id: quiet, name: 'потом', color: null, ...kept },
        createdAt: '2026-12-20T09:00:00.700Z',
      },
    ])
    expect(snapshot.counts).toEqual({ all: 7, today: 5, tomorrow: 2, next7: 4, inbox: 6 })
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
    // A write, so that nothing read before it is kept and the snapshot below asks the file.
    await tasks.createTask({ title: 'До чтения', day: null })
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
  expect(() => tasks.watchOpenTasks('сегодня', () => {})).toThrow('Дата')
})
