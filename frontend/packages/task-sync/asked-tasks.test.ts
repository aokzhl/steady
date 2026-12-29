import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type { FoundTasks, ListContext, TaskQuery, TaskSpace } from '@steady/task-sync'
import {
  askedLists,
  mostFound,
  readTaskReference,
  taskReference,
  taskState,
  type AskedList,
} from '@steady/task-sync/asked-tasks'
import { noFilter } from '@steady/task-sync/list-filter'
import { pathLabel } from '@steady/task-sync/subtask'
import { inboxProject } from '@steady/task-sync/time-report'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, calendarOf, itemsOf, ticking, when } from './tooling/watches.ts'

// The clock of the tests is on Wednesday.
const today = '2026-12-23'
const monday = '2026-12-21'
const tuesday = '2026-12-22'
const sunday = '2026-12-27'

const { open } = testSpaces()

const query = (more: Partial<TaskQuery> = {}): TaskQuery => ({
  ...{ list: 'all', days: null, state: 'any', project: null, labels: [], match: 'any', words: [] },
  ...more,
})
async function find(tasks: TaskSpace, more: Partial<TaskQuery> = {}): Promise<FoundTasks> {
  const answer = await tasks.findTasks(query(more))
  if ('problem' in answer) throw new Error(answer.problem)
  return answer
}
/** The found occurrences by the paths of their tasks, with their days. */
const found = async (...of: Parameters<typeof find>) =>
  (await find(...of)).found.map(({ item }) =>
    [pathLabel(item), item.scheduledOn].filter(Boolean).join(' '),
  )
const ids = async (...of: Parameters<typeof find>) =>
  (await find(...of)).found.map(({ item }) => item.id)
const listed = async (tasks: TaskSpace, list: ListContext, filter = noFilter) =>
  (await itemsOf(tasks, today, list, filter)).map(({ id }) => id)

/** Tasks of every kind that the lists tell apart. */
async function fill(tasks: TaskSpace) {
  const [studio, old] = [
    await tasks.createProject({ name: 'Студия' }),
    await tasks.createProject({ name: 'Ремонт' }),
  ]
  const [design, urgent] = [
    await tasks.createLabel({ name: 'дизайн' }),
    await tasks.createLabel({ name: 'важное' }),
  ]
  const late = await tasks.createTask({ title: 'Ответы', day: monday, project: studio.id })
  await tasks.setTaskLabel(late.taskId, design.id, true)
  const layout = await tasks.createTask({ title: 'Макет', day: today, project: studio.id })
  const draft = await tasks.addChild(layout.taskId, { title: 'Черновик' })
  await tasks.setTaskLabel(draft.taskId, urgent.id, true)
  await tasks.addChild(layout.taskId, { title: 'Ревью' })
  await tasks.createTask({ title: 'Обзор', day: '2026-12-24' })
  await tasks.createTask({ title: 'Идеи', day: null })
  const done = await tasks.createTask({ title: 'Письмо', day: tuesday, project: studio.id })
  await tasks.setCompleted(done.id, true)
  const gone = await tasks.createTask({ title: 'Лекция', day: today })
  await tasks.deleteTask(gone.taskId)
  await tasks.createTask({ title: 'Обои', day: monday, project: old.id })
  const painted = await tasks.createTask({ title: 'Краска', day: monday, project: old.id })
  await tasks.setCompleted(painted.id, true)
  await tasks.archiveProject(old.id)
  await addSeries(tasks, 'Зал', { day: monday, repeat: { kind: 'daily' } })
  await addSeries(tasks, 'Итоги', { day: monday, repeat: { kind: 'weekly' } })
  return { studio, old, design, urgent, layout, draft }
}

describe('what the Assistant finds', () => {
  test('is what the lists of Steady show, in their order', async () => {
    const tasks = open(accountA, ticking())
    const { studio, old, design, urgent } = await fill(tasks)
    const shared = askedLists.filter((list) =>
      (
        ['all', 'today', 'tomorrow', 'next7', 'inbox', 'completed', 'deleted'] as AskedList[]
      ).includes(list),
    ) as ('all' | 'today')[]
    for (const list of shared) {
      const expected = await listed(tasks, list)
      expect(expected).not.toEqual([])
      expect(await ids(tasks, { list }), list).toEqual(expected)
      // A project with a period is the shared list of that project.
      const period = list as 'all' | 'today'
      const ofStudio = !['deleted', 'inbox'].includes(list)
      if (ofStudio)
        expect(await ids(tasks, { list, project: studio.id }), list).toEqual(
          await listed(tasks, { project: studio.id }, { ...noFilter, period }),
        )
      for (const match of ['any', 'all'] as const)
        if (ofStudio)
          expect(
            (await find(tasks, { list, labels: [design.id, urgent.id], match })).found.map(
              ({ item }) => item.parent?.id ?? item.id,
            ),
            list,
          ).toEqual(
            await listed(tasks, list, { ...noFilter, labels: [design.id, urgent.id], match }),
          )
    }
    expect(await ids(tasks, { project: inboxProject })).toEqual(await listed(tasks, 'inbox'))
    // An archived project shows its open tasks, and the others do not.
    expect(await found(tasks, { project: old.id })).toEqual(['Обои ' + monday])
    expect(await ids(tasks, { project: old.id })).toEqual(await listed(tasks, { project: old.id }))
    expect(await found(tasks, { list: 'completed', project: old.id })).toEqual(['Краска ' + monday])
    expect((await found(tasks)).join()).not.toContain('Обои')
  })

  test('is the groups «Просроченные» and «Без даты», without the missed days of a series', async () => {
    const tasks = open(accountA, ticking())
    await fill(tasks)
    const overdue = (await itemsOf(tasks, today, 'today')).filter(
      ({ group }) => group.kind === 'overdue',
    )
    expect(await ids(tasks, { list: 'overdue' })).toEqual(overdue.map(({ id }) => id))
    expect(await found(tasks, { list: 'overdue' })).toEqual(['Ответы ' + monday])
    // A week whose day is not chosen is no task without a date.
    expect(await found(tasks, { list: 'undated' })).toEqual(['Идеи'])
  })

  test('is each day of the calendar with the week whose day is not chosen', async () => {
    const tasks = open(accountA, ticking())
    await fill(tasks)
    const days = { from: monday, through: sunday }
    const { planned, week } = await calendarOf(tasks, monday, sunday, today)
    expect(week.map(({ title }) => title)).toEqual(['Итоги'])
    expect(await ids(tasks, { list: 'calendar', days })).toEqual(
      [...planned, ...week].map(({ id }) => id),
    )
    const before = { list: 'calendar', days: { from: monday, through: tuesday } } as const
    const states = (await find(tasks, before)).found.map(({ item }) => [
      item.title,
      taskState(item, today),
    ])
    expect(states).toEqual([
      ...[
        ['Ответы', 'overdue'],
        ['Краска', 'done'],
        ['Зал', 'missed'],
        ['Письмо', 'done'],
      ],
      ...[
        ['Зал', 'missed'],
        ['Итоги', 'open'],
      ],
    ])
    expect(await found(tasks, { ...before, state: 'open' })).toEqual([
      ...['Ответы ' + monday, 'Зал ' + monday, 'Зал ' + tuesday, 'Итоги'],
    ])
    expect(await found(tasks, { ...before, state: 'done' })).toEqual([
      ...['Краска ' + monday, 'Письмо ' + tuesday],
    ])
    // The week is over, so nothing of it is of the next one.
    const next = { from: '2026-12-28', through: '2027-01-03' }
    expect(await found(tasks, { list: 'calendar', days: next })).not.toContain('Итоги')
  })

  test('has the marks and the deletions of the days that are asked for', async () => {
    const tasks = open(accountA, ticking())
    await fill(tasks)
    const day = (day: string) => ({ from: day, through: day })
    // Marked on Wednesday, whatever day they were planned for.
    expect(await found(tasks, { list: 'completed', days: day(today) })).toEqual([
      ...['Краска ' + monday, 'Письмо ' + tuesday],
    ])
    expect(await found(tasks, { list: 'completed', days: day(tuesday) })).toEqual([])
    expect(await found(tasks, { list: 'deleted', days: day(today) })).toEqual(['Лекция ' + today])
    expect(await found(tasks, { list: 'deleted', days: day(monday) })).toEqual([])
  })

  test('has each word in the title or in the note, also of a subtask', async () => {
    const tasks = open(accountA, ticking())
    const { layout, draft, urgent } = await fill(tasks)
    await tasks.setNote(layout.taskId, 'Проверить **страховку** машины')
    await tasks.setNote(draft.taskId, 'Полис')
    const words = (...words: string[]) => find(tasks, { list: 'everywhere', words })
    const byNote = async (...of: string[]) =>
      (await words(...of)).found.map(({ item, isByNote }) => [pathLabel(item), isByNote])
    expect(await byNote('МАКЕТ')).toEqual([['Макет', false]])
    expect(await byNote('страховк')).toEqual([['Макет', true]])
    expect(await byNote('макет', 'машин')).toEqual([['Макет', true]])
    expect(await byNote('полис')).toEqual([['Макет › Черновик', true]])
    // Done tasks and the ones of an archived project are found, the open ones first; deleted ones are not.
    expect((await byNote('о')).map(([title]) => title)).toEqual(
      expect.arrayContaining(['Обои', 'Письмо', 'Макет › Черновик']),
    )
    expect(await byNote('лекци')).toEqual([])
    expect(await words('нет такого')).toEqual({ found: [], total: 0 })
    // What the search of the window finds for one word, it finds too.
    for (const word of ['о', 'маке', 'зал']) {
      const search = {
        query: word,
        list: 'all',
        filter: noFilter,
        today,
        everywhere: true,
      } as const
      expect((await words(word)).found.map(({ item }) => item.id)).toEqual(
        (await tasks.searchTasks(search)).results.map(({ item }) => item.id),
      )
    }
    const labelled = { list: 'everywhere', labels: [urgent.id] } as const
    expect(await found(tasks, labelled)).toEqual([`Макет › Черновик ${today}`])
  })

  test('is the open subtask of a done task, and no done subtask among the open ones', async () => {
    const tasks = open(accountA, ticking())
    const label = await tasks.createLabel({ name: 'важное' })
    const done = await tasks.createTask({ title: 'Отчёт', day: monday })
    await tasks.addChild(done.taskId, { title: 'Проверить' })
    await tasks.setCompleted(done.id, true)
    const parent = await tasks.createTask({ title: 'Макет', day: monday })
    const child = await tasks.addChild(parent.taskId, { title: 'Черновик' })
    await tasks.setTaskLabel(child.taskId, label.id, true)
    await tasks.setCompleted(child.id, true)
    const left = [`Отчёт › Проверить ${monday}`, `Макет ${monday}`]
    for (const list of ['all', 'overdue'] as const) {
      expect(await found(tasks, { list }), list).toEqual(left)
      expect(await found(tasks, { list, labels: [label.id] }), list).toEqual([])
    }
    const days = { from: monday, through: monday }
    expect(await found(tasks, { list: 'calendar', days, state: 'open' })).toEqual(left)
    expect(await found(tasks, { list: 'calendar', days, state: 'done' })).toEqual([
      'Отчёт ' + monday,
    ])
    expect(await found(tasks, { list: 'all', words: ['провер'] })).toEqual([left[0]])
  })

  test('is what an archived project shows, whatever the period', async () => {
    const tasks = open(accountA, ticking())
    const { old } = await fill(tasks)
    const wallpaper = 'Обои ' + monday
    const ofOld = (more: Partial<TaskQuery>) => found(tasks, { project: old.id, ...more })
    expect(await ofOld({ list: 'overdue' })).toEqual([wallpaper])
    expect(await ofOld({ list: 'today' })).toEqual([wallpaper])
    expect(await ofOld({ list: 'undated' })).toEqual([])
    const days = { from: monday, through: tuesday }
    expect(await ofOld({ list: 'calendar', days })).toEqual(['Краска ' + monday, wallpaper])
    expect(await ofOld({ list: 'calendar', days, words: ['крас'] })).toEqual(['Краска ' + monday])
    expect(await ofOld({ list: 'calendar', days: { from: today, through: today } })).toEqual([])
  })

  test('is told as cut when there is more', async () => {
    const tasks = open(accountA, ticking())
    for (let count = 0; count < mostFound + 1; count += 1)
      await tasks.createTask({ title: `Дело ${count}`, day: null })
    const { found, total } = await find(tasks)
    expect([found.length, total]).toEqual([mostFound, mostFound + 1])
  })

  test('refuses days that cannot be', async () => {
    const tasks = open(accountA)
    const wrong: [Partial<TaskQuery>, RegExp][] = [
      [{ list: 'calendar' }, /нужны/],
      [{ days: { from: '2026-02-31', through: today } }, /2026-02-31/],
      [{ days: { from: today, through: monday } }, /раньше/],
      [{ list: 'calendar', days: { from: '2020-01-01', through: today } }, /года/],
    ]
    for (const [asked, told] of wrong)
      expect(await tasks.findTasks(query(asked))).toEqual({ problem: expect.stringMatching(told) })
  })
})

describe('an occurrence by its name', () => {
  const read = async (tasks: TaskSpace, ...names: string[]) =>
    (await tasks.readTasks(names.map((name) => readTaskReference(name)!))).map(
      (each) =>
        each && [
          pathLabel(each.item),
          each.item.scheduledOn,
          taskState(each.item, today),
          each.note,
        ],
    )

  test('is read back, whatever day of a series it is of', async () => {
    const tasks = open(accountA, ticking())
    const { layout, draft } = await fill(tasks)
    await tasks.setNote(draft.taskId, 'Полис')
    const everything = [
      ...(await find(tasks, { list: 'calendar', days: { from: monday, through: sunday } })).found,
      ...(await find(tasks, { list: 'deleted' })).found,
      ...(await find(tasks, { list: 'undated' })).found,
    ].map(({ item }) => item)
    const names = everything.map(taskReference)
    expect(new Set(names).size).toBe(names.length)
    const again = await tasks.readTasks(names.map((name) => readTaskReference(name)!))
    expect(again.map((each) => each?.item.id)).toEqual(everything.map(({ id }) => id))
    expect(await read(tasks, draft.taskId, layout.taskId)).toEqual([
      ['Макет › Черновик', today, 'open', 'Полис'],
      ['Макет', today, 'open', null],
    ])
  })

  test('without a day is the current one of a series; what is gone is told', async () => {
    const tasks = open(accountA, ticking())
    const gym = await addSeries(tasks, 'Зал', { day: monday, repeat: { kind: 'daily' } })
    const warm = await tasks.addChild(gym.taskId, { title: 'Разминка' })
    expect(await read(tasks, gym.taskId, `${gym.taskId}@${monday}`)).toEqual([
      ['Зал', today, 'open', null],
      ['Зал', monday, 'missed', null],
    ])
    expect(await read(tasks, `${warm.taskId}@2026-12-24`)).toEqual([
      ['Зал › Разминка', '2026-12-24', 'open', null],
    ])
    // Before the series, a week of a series of days, and no task at all.
    const none = [`${gym.taskId}@2026-12-20`, `${gym.taskId}@week-${monday}`, randomUUID()]
    expect(await read(tasks, ...none)).toEqual([null, null, null])
    // The day it was moved to is not the one it is of.
    const [moved] = await tasks.readTasks([readTaskReference(`${gym.taskId}@${today}`)!])
    await tasks.setSchedule(moved!.item.id, { day: sunday, plannedTime: null })
    expect(await read(tasks, `${gym.taskId}@${today}`)).toEqual([['Зал', sunday, 'open', null]])
  })

  test('is read back for a subtask that was deleted by itself', async () => {
    const tasks = open(accountA, ticking())
    const task = await tasks.createTask({ title: 'Макет', day: today })
    const child = await tasks.addChild(task.taskId, { title: 'Черновик' })
    const gym = await addSeries(tasks, 'Зал', { day: monday, repeat: { kind: 'daily' } })
    const warm = await tasks.addChild(gym.taskId, { title: 'Разминка' })
    await tasks.deleteTask(child.taskId)
    await tasks.deleteTask(warm.taskId)
    const deleted = (await find(tasks, { list: 'deleted' })).found.map(({ item }) => item)
    expect(await read(tasks, ...deleted.map(taskReference))).toEqual(
      deleted.map((item) => [pathLabel(item), item.scheduledOn, 'deleted', null]),
    )
    expect(deleted).toHaveLength(2)
  })

  test('is watched live', async () => {
    const tasks = open(accountA, ticking())
    const task = await tasks.createTask({ title: 'Макет', day: today })
    const references = [readTaskReference(task.taskId)!]
    const shown = when<Awaited<ReturnType<TaskSpace['readTasks']>>>(
      (...on) => tasks.watchTasks(references, ...on),
      ([each]) => each?.item.completed === true,
    )
    await tasks.setCompleted(task.id, true)
    expect((await shown)[0]!.item.title).toBe('Макет')
  })

  test('is no other text', () => {
    const task = randomUUID()
    for (const wrong of [
      '',
      'Макет',
      task + '@',
      task + '@2026-02-31',
      task + '@завтра',
      task + 'x',
    ])
      expect(readTaskReference(wrong)).toBeNull()
    expect(readTaskReference(` ${task.toUpperCase()}@week-2026-12-23 `)).toEqual({
      ...{ task, source: { period: 'week', on: monday } },
    })
  })
})

test('what was changed without a network counts before Focus has it', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const late = await mac.createTask({ title: 'Ответы', day: monday })
  await sync(mac, focus)
  focus.online = false
  await mac.setCompleted(late.id, true)
  await mac.createTask({ title: 'Обзор', day: tuesday })
  expect(await found(mac, { list: 'overdue' })).toEqual(['Обзор ' + tuesday])
  focus.online = true
  // The network is back, and the changes may still wait for their turn.
  expect(await found(mac, { list: 'overdue' })).toEqual(['Обзор ' + tuesday])
  expect(await found(mac, { list: 'completed' })).toEqual(['Ответы ' + monday])
})
