import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, test } from 'vitest'

import type {
  ListContext,
  ProjectListItem,
  Repeat,
  TaskListItem,
  TaskSpace,
} from '@steady/task-sync'
import { noFilter } from '@steady/task-sync/list-filter'
import { isInCalendar } from '@steady/task-sync/calendar'
import { newSubtaskNote } from '@steady/task-sync/series'
import { childrenShown, pathLabel } from '@steady/task-sync/subtask'
import { newDraft } from '@steady/task-sync/task-draft'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import {
  addSeries,
  countsOf,
  detailsOf,
  itemsOf,
  outline,
  periodOf,
  when,
} from './tooling/watches.ts'

const { open, closeAll, databaseOf } = testSpaces()
// 21 December 2026 is a Monday, and the current day is Wednesday.
const [monday, tuesday, wednesday, thursday, friday] = [21, 22, 23, 24, 25].map(
  (date) => `2026-12-${date}`,
) as [string, string, string, string, string]
const nextMonday = '2026-12-28'
const daily = { kind: 'daily' } as const
const weekly = { kind: 'weekly' } as const
const weekdays = { kind: 'weekdays' } as const

/** A clock that stands on a day until it is set to another one, and never gives one moment twice. */
function clock(day = wednesday) {
  let moment = 0
  const at = {
    day,
    now: () => new Date(new Date(`${at.day}T09:00:00`).getTime() + (moment += 100)),
  }
  return at
}
/** The titles of the subtasks with a mark at the done ones. */
const marksOf = ({ children }: Pick<TaskListItem, 'children'>) =>
  children.map(({ title, completed }) => title + (completed ? ' ✓' : ''))
const at = async (tasks: TaskSpace, day: string) => (await periodOf(tasks, day, day))[0]!
const only = async (tasks: TaskSpace, list: ListContext, day = wednesday) => {
  const items = await itemsOf(tasks, day, list)
  expect(items).toHaveLength(1)
  return items[0]!
}
/** The subtasks of each day of a week: «2026-12-23: Вода ✓, Плед». */
const week = async (tasks: TaskSpace, from = monday, through = '2026-12-27') =>
  (await periodOf(tasks, from, through)).map(
    (item) => `${item.scheduledOn}${item.completed ? ' ✓' : ''}: ${marksOf(item).join(', ')}`,
  )
const step = (title: string) => ({ id: randomUUID(), title, note: null, labels: [] })
/** «Прогулка» of every day from Monday on, with «Вода» and «Плед» from its beginning. */
async function walk(tasks: TaskSpace, repeat: Repeat = daily, day = monday) {
  const created = await addSeries(tasks, 'Прогулка', {
    day,
    repeat,
    children: [step('Вода'), step('Плед')],
  })
  return { ...created, water: created.children![0]!, blanket: created.children![1]! }
}
const rowsOf = (tasks: TaskSpace) =>
  databaseOf(tasks).getAll<{ id: string }>('SELECT * FROM task_occurrences')

describe.each(['guest', accountA])('the subtasks of a series of %s', (owner) => {
  test('have a mark of their own for each day', async () => {
    let tasks = open(owner, clock())
    const { id, water } = await walk(tasks, daily, wednesday)
    expect(water).toMatchObject({
      scheduledOn: wednesday,
      parent: { id },
      series: { on: wednesday },
    })
    await tasks.setCompleted(water.id, true)
    expect(marksOf(await only(tasks, 'today'))).toEqual(['Вода ✓', 'Плед'])
    expect((await only(tasks, 'today')).progress).toEqual({ done: 1, total: 2 })
    const tomorrow = await only(tasks, 'tomorrow')
    expect(marksOf(tomorrow)).toEqual(['Вода', 'Плед'])
    // The first mark of a day whose occurrence has no row writes that one too.
    await tasks.setCompleted(tomorrow.children[1]!.id, true)
    await tasks.setCompleted(tomorrow.children[1]!.id, true)
    const expected = [
      `${wednesday}: Вода ✓, Плед`,
      `${thursday}: Вода, Плед ✓`,
      `${friday}: Вода, Плед`,
    ]
    expect(await week(tasks, wednesday, friday)).toEqual(expected)
    await closeAll()
    tasks = open(owner, clock())
    expect(await week(tasks, wednesday, friday)).toEqual(expected)
    // Taking a mark away that nobody made writes nothing.
    const before = await rowsOf(tasks)
    await tasks.setCompleted((await at(tasks, friday)).children[0]!.id, false)
    expect(await rowsOf(tasks)).toEqual(before)
    expect(await countsOf(tasks, wednesday)).toMatchObject({ today: 1, tomorrow: 1, all: 1 })
  })

  test('added later are of the current open occurrence and the next ones, not of the past', async () => {
    const time = clock(monday)
    const tasks = open(owner, time)
    const { taskId } = await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily })
    const ahead = await at(tasks, friday)
    await tasks.setCompleted(ahead.id, true)
    // Tuesday is missed but moved ahead, so it is still to do.
    const moved = await at(tasks, tuesday)
    await tasks.setSchedule(moved.id, { day: '2026-12-26', plannedTime: null })
    time.day = wednesday
    const added = await tasks.addChild(taskId, { title: 'Вода' })
    expect(added).toMatchObject({ scheduledOn: wednesday, parent: { taskId } })
    expect(await week(tasks)).toEqual([
      `${monday}: `,
      `${wednesday}: Вода`,
      `${thursday}: Вода`,
      `${friday} ✓: `,
      '2026-12-26: Вода',
      '2026-12-26: Вода',
      '2026-12-27: Вода',
    ])
    // Once today is done the current one is of tomorrow.
    const today = await only(tasks, 'today')
    await tasks.setCompleted(today.id, true)
    const next = await tasks.addChild(taskId, { title: 'Плед' })
    expect(next).toMatchObject({ scheduledOn: thursday })
    expect(marksOf(await at(tasks, wednesday))).toEqual(['Вода'])
    expect(marksOf(await at(tasks, thursday))).toEqual(['Вода', 'Плед'])
    // The details of one that is over tell where the new one shows.
    const note = async (day: string) => newSubtaskNote(await at(tasks, day), wednesday)
    expect(await note(monday)).toContain('следующих')
    expect(await note(wednesday)).toContain('следующих')
    expect(await note(thursday)).toBeNull()
  })

  test('follow the occurrence that is moved, with their marks', async () => {
    const tasks = open(owner, clock())
    const { id, water } = await walk(tasks)
    expect(id).toBe((await at(tasks, wednesday)).id)
    await tasks.setCompleted(water.id, true)
    const to = '2026-12-31'
    await tasks.setSchedule(id, { day: to, plannedTime: null })
    expect(await week(tasks, wednesday, thursday)).toEqual([`${thursday}: Вода, Плед`])
    // The day has its own one too.
    expect((await week(tasks, to, to)).sort()).toEqual([`${to}: Вода ✓, Плед`, `${to}: Вода, Плед`])
    expect(await detailsOf(tasks, water.id)).toMatchObject({ scheduledOn: to, completed: true })
    await tasks.undoMove({ occurrence: id, from: wednesday, to })
    expect(await week(tasks, wednesday, thursday)).toEqual([
      `${wednesday}: Вода ✓, Плед`,
      `${thursday}: Вода, Плед`,
    ])
  })

  test('keep their marks when the rule changes', async () => {
    const tasks = open(owner, clock())
    await walk(tasks)
    const mark = async (day: string) =>
      tasks.setCompleted((await at(tasks, day)).children[0]!.id, true)
    for (const day of [wednesday, thursday, friday, '2026-12-26']) await mark(day)
    await tasks.setCompleted((await at(tasks, thursday)).id, true)
    await tasks.setSchedule((await at(tasks, friday)).id, { day: '2026-12-27', plannedTime: null })
    const { id } = await at(tasks, wednesday)
    const mondays = { kind: 'days', days: [1] } as const
    const next = await tasks.setSchedule(id, { day: wednesday, plannedTime: null, repeat: mondays })
    // Something was done on each of them. The user goes on with the one that is open.
    expect(next).toBeNull()
    expect(await week(tasks, wednesday, nextMonday)).toEqual([
      `${wednesday}: Вода ✓, Плед`,
      `${thursday} ✓: Вода ✓, Плед`,
      '2026-12-26: Вода ✓, Плед',
      '2026-12-27: Вода ✓, Плед',
      `${nextMonday}: Вода, Плед`,
    ])
    // The counts agree with the lists.
    expect(await countsOf(tasks, '2026-12-26')).toMatchObject({ today: 1 })
    // Without its mark a day follows the rule again.
    await tasks.setCompleted((await at(tasks, '2026-12-26')).children[0]!.id, false)
    expect(await week(tasks, '2026-12-26', '2026-12-26')).toEqual([])
    expect(await countsOf(tasks, '2026-12-26')).toMatchObject({ today: 0 })
  })

  test('of a one-off task that repeats stay with the first day, and the next ones begin anew', async () => {
    const tasks = open(owner, clock())
    const { id, taskId } = await tasks.createTask({ title: 'Прогулка', day: tuesday })
    const water = await tasks.addChild(taskId, { title: 'Вода' })
    await tasks.addChild(taskId, { title: 'Плед' })
    await tasks.setCompleted(water.id, true)
    const next = await tasks.setSchedule(id, { day: tuesday, plannedTime: 540, repeat: daily })
    // The overdue one is a day that was missed.
    expect(next).toMatchObject({ scheduledOn: wednesday, children: [{ title: 'Вода' }, {}] })
    expect(await week(tasks, tuesday, thursday)).toEqual([
      `${tuesday}: Вода ✓, Плед`,
      `${wednesday}: Вода, Плед`,
      `${thursday}: Вода, Плед`,
    ])
    expect((await at(tasks, tuesday)).id).toBe(id)
  })

  test('of the draft are created with the series and its current occurrence', async () => {
    const tasks = open(owner, clock())
    const label = await tasks.createLabel({ name: 'важное' })
    await tasks.saveDraft({
      ...newDraft('today', wednesday),
      title: 'Планёрка',
      repeat: weekly,
      children: [{ ...step('Повестка'), note: 'Три пункта', labels: [label.id] }],
      newChild: 'Протокол',
    })
    const created = await tasks.createTaskFromDraft()
    expect(created).toMatchObject({ series: { period: 'week', on: monday } })
    expect(created.children!.map(({ title }) => title)).toEqual(['Повестка', 'Протокол'])
    const { children } = await only(tasks, 'today')
    expect(children.map(({ id }) => id)).toEqual(created.children!.map(({ id }) => id))
    expect(await detailsOf(tasks, children[0]!.id)).toMatchObject({
      note: 'Три пункта',
      labels: [label],
      series: { period: 'week' },
      parent: { title: 'Планёрка' },
    })
    await tasks.setCompleted(children[0]!.id, true)
    expect(marksOf(await only(tasks, 'today', nextMonday))).toEqual(['Повестка', 'Протокол'])
    // The week is skipped with all of it, not a subtask alone.
    await expect(tasks.setSkipped(children[1]!.id, true)).rejects.toThrow('неделю')
    await tasks.setSkipped(created.id, true)
    expect((await only(tasks, 'all')).series).toMatchObject({ on: nextMonday })
    await tasks.setSkipped(created.id, false)
    // A day of the week and none again keep the marks.
    await tasks.setSchedule(created.id, { day: friday, plannedTime: null })
    expect(marksOf(await at(tasks, friday))).toEqual(['Повестка ✓', 'Протокол'])
    await tasks.setSchedule(created.id, { day: null, plannedTime: null })
    expect(marksOf(await only(tasks, 'today'))).toEqual(['Повестка ✓', 'Протокол'])
  })

  test('stay with the last occurrence when the series ends, and repeat with it again', async () => {
    const tasks = open(owner, clock())
    const { id, taskId, water } = await walk(tasks)
    await tasks.setCompleted(water.id, true)
    await tasks.setSchedule(id, { day: wednesday, plannedTime: null, repeat: null })
    expect(await only(tasks, 'all')).toMatchObject({ id, series: null })
    // It is a one-off task: done, it stays for the open one.
    await tasks.setCompleted(id, true)
    expect(await only(tasks, 'all')).toMatchObject({ keptForChildren: true })
    expect(marksOf(await only(tasks, 'today'))).toEqual(['Вода ✓', 'Плед'])
    await tasks.setCompleted(id, false)
    const later = await tasks.addChild(taskId, { title: 'Мяч' })
    await tasks.deleteTask(later.taskId)
    expect(outline(await itemsOf(tasks, wednesday, 'deleted'))).toEqual(['Прогулка › Мяч'])
    await tasks.restoreTask(later.taskId)
    await tasks.setSchedule(id, { day: wednesday, plannedTime: null, repeat: weekdays })
    expect(await week(tasks, tuesday, friday)).toEqual([
      `${tuesday}: `,
      `${wednesday}: Вода ✓, Плед, Мяч`,
      `${thursday}: Вода, Плед, Мяч`,
      `${friday}: Вода, Плед, Мяч`,
    ])
  })

  test.each([
    ['the day it was done on', wednesday, true],
    ['a missed day', tuesday, false],
  ])(
    'added later stay with the last occurrence when the series ends with %s',
    async (_of, day, done) => {
      const tasks = open(owner, clock())
      const project = await tasks.createProject({ name: 'Студия' })
      const { taskId } = await addSeries(tasks, 'Прогулка', {
        day: monday,
        repeat: daily,
        project: project.id,
      })
      const { id } = await at(tasks, day)
      if (done) await tasks.setCompleted(id, true)
      await tasks.addChild(taskId, { title: 'Вода' })
      // It is of the next open one alone, until this one is all that is left of the series.
      expect(marksOf(await at(tasks, day))).toEqual([])
      await tasks.setSchedule(id, { day, plannedTime: null, repeat: null })
      const last = await only(tasks, 'all')
      expect(last).toMatchObject({ id, series: null, completed: done, keptForChildren: done })
      expect(marksOf(last)).toEqual(['Вода'])
      // A done one with an open subtask is no open task of its project.
      const [counted] = await when<ProjectListItem[]>((...on) => tasks.watchProjects({}, ...on))
      expect(counted!.open).toBe(done ? 0 : 1)
      await tasks.setCompleted(last.children[0]!.id, true)
      expect(marksOf(await only(tasks, done ? 'completed' : 'all'))).toEqual(['Вода ✓'])
    },
  )

  test('are one row in «Удалённые» whatever days they were done on, and come back with the marks', async () => {
    const tasks = open(owner, clock())
    const { taskId, water } = await walk(tasks, daily, wednesday)
    for (const day of [wednesday, thursday, friday])
      await tasks.setCompleted((await at(tasks, day)).children[0]!.id, true)
    await tasks.deleteTask(water.taskId)
    expect(marksOf(await at(tasks, thursday))).toEqual(['Плед'])
    const deleted = await only(tasks, 'deleted')
    expect(pathLabel(deleted)).toBe('Прогулка › Вода')
    expect(await detailsOf(tasks, deleted.id)).toMatchObject({ title: 'Вода' })
    await tasks.deleteTask(taskId)
    expect(outline(await itemsOf(tasks, wednesday, 'deleted')).sort()).toEqual([
      'Прогулка',
      'Прогулка › Вода',
      'Прогулка › Плед',
    ])
    await expect(tasks.restoreTask(water.taskId)).rejects.toThrow('Сначала восстановите')
    await tasks.restoreTask(taskId)
    await tasks.restoreTask(water.taskId)
    expect(await week(tasks, wednesday, friday)).toEqual(
      [wednesday, thursday, friday].map((day) => `${day}: Вода ✓, Плед`),
    )
    expect(await itemsOf(tasks, wednesday, 'deleted')).toEqual([])
  })

  test('leave nothing when the creation of the series is undone', async () => {
    const tasks = open(owner, clock())
    const { id, taskId, water } = await walk(tasks, daily, wednesday)
    await tasks.setCompleted((await at(tasks, friday)).children[1]!.id, true)
    await tasks.deleteTask(water.taskId)
    await tasks.undoCreation(taskId)
    expect(await rowsOf(tasks)).toEqual([])
    expect(await databaseOf(tasks).getAll('SELECT * FROM tasks')).toEqual([])
    for (const gone of [id, water.id]) expect(await detailsOf(tasks, gone)).toBeNull()
    await expect(tasks.setCompleted(water.id, true)).rejects.toThrow('не найдена')
  })

  test('are found once, by their words and by their label', async () => {
    const tasks = open(owner, clock())
    const label = await tasks.createLabel({ name: 'важное' })
    const { water } = await walk(tasks)
    await tasks.setTaskLabel(water.taskId, label.id, true)
    await tasks.setNote(water.taskId, 'Два литра')
    for (const day of [tuesday, wednesday, thursday])
      await tasks.setCompleted((await at(tasks, day)).id, true)
    await tasks.setCompleted((await at(tasks, wednesday)).children[0]!.id, true)
    const search = { list: 'today', filter: noFilter, today: wednesday, everywhere: true } as const
    for (const query of ['вода', 'литра']) {
      const { results, total } = await tasks.searchTasks({ query, ...search })
      expect(total).toBe(1)
      expect(results[0]).toMatchObject({
        item: { title: 'Вода', scheduledOn: friday, completed: false },
        opens: 'all',
      })
    }
    // The next open occurrence is the context of the subtask the filter keeps.
    expect(await only(tasks, { label: label.id })).toMatchObject({
      scheduledOn: friday,
      contextOnly: true,
      progress: { done: 0, total: 2 },
      children: [{ title: 'Вода' }],
    })
    // Of the done days only the one the subtask is done on.
    const completed = { ...noFilter, period: 'completed' } as const
    const done = await itemsOf(tasks, wednesday, { label: label.id }, completed)
    expect(done.map(({ scheduledOn }) => scheduledOn)).toEqual([wednesday])
  })

  test('that stay open do not keep a done day, which is not opened for them', async () => {
    const tasks = open(owner, clock())
    const { id } = await walk(tasks)
    await tasks.setCompleted(id, true)
    const done = await only(tasks, 'completed')
    expect(done).toMatchObject({ completed: true, keptForChildren: false })
    expect(childrenShown(done, [])).toEqual({ open: false, fixed: false })
    // The calendar takes it for a done one too.
    expect(isInCalendar(done, false)).toBe(false)
    expect(marksOf(done)).toEqual(['Вода', 'Плед'])
    expect((await only(tasks, 'all')).scheduledOn).toBe(thursday)
  })

  test('show in the details of a day nobody touched, also after the file is opened anew', async () => {
    let tasks = open(owner, clock())
    await walk(tasks)
    const { children } = await at(tasks, friday)
    const { id } = children[0]!
    await tasks.saveViewState({ occurrence: id })
    await closeAll()
    tasks = open(owner, clock())
    expect((await tasks.readViewState()).occurrence).toBe(id)
    expect(await detailsOf(tasks, id)).toMatchObject({
      title: 'Вода',
      scheduledOn: friday,
      completed: false,
      parent: { title: 'Прогулка' },
      children: [],
    })
    // The open details follow the first mark, which writes the row.
    const marked = when<unknown>((listener, onError) =>
      tasks.watchTask(id, (details) => void (details?.completed && listener(details)), onError),
    )
    await tasks.setCompleted(id, true)
    expect(await marked).toMatchObject({ id, completed: true })
  })
})

const zone = process.env.TZ
afterEach(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

test('the days of a subtask go by the local day it was added on, whatever zone the device is in', async () => {
  process.env.TZ = 'Asia/Almaty'
  // Half past midnight of Thursday in Almaty is still Wednesday in UTC and in New York.
  let moment = new Date('2026-12-23T19:30:00.000Z')
  const tasks = open('guest', { now: () => moment })
  const { taskId } = await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily })
  const added = await tasks.addChild(taskId, { title: 'Вода' })
  expect(added.scheduledOn).toBe(thursday)
  expect(await week(tasks, tuesday, friday)).toEqual([
    `${tuesday}: `,
    `${wednesday}: `,
    `${thursday}: Вода`,
    `${friday}: Вода`,
  ])
  // In New York it is the evening of Wednesday, which is the current day there.
  process.env.TZ = 'America/New_York'
  expect(await week(tasks, tuesday, thursday)).toEqual([
    `${tuesday}: `,
    `${wednesday}: Вода`,
    `${thursday}: Вода`,
  ])
  // A minute before midnight it is of this day, a minute after it of the next one.
  process.env.TZ = 'Asia/Almaty'
  moment = new Date('2026-12-24T18:59:00.000Z')
  expect((await tasks.addChild(taskId, { title: 'Плед' })).scheduledOn).toBe(thursday)
  moment = new Date('2026-12-24T19:01:00.000Z')
  expect((await tasks.addChild(taskId, { title: 'Мяч' })).scheduledOn).toBe(friday)
  expect(await week(tasks, thursday, friday)).toEqual([
    `${thursday}: Вода, Плед`,
    `${friday}: Вода, Плед, Мяч`,
  ])
  await closeAll()
})
