import { describe, expect, test } from 'vitest'

import type { TaskSpace } from '@steady/task-sync'
import {
  addToDayLabel,
  byDay,
  dayTasksLabel,
  dayTitle,
  isInCalendar,
  monthDays,
  monthTitle,
  shiftMonth,
  shownMonth,
} from '@steady/task-sync/calendar'
import {
  movedElsewhereProblem,
  movedMeanwhileProblem,
  seriesDayProblem,
  weekDayProblem,
} from '@steady/task-sync/task-refusal'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, calendarOf, daysOf, detailsOf, itemsOf } from './tooling/watches.ts'

test('the month follows today until the user chooses another one', () => {
  expect(shownMonth({ month: null, day: null }, '2026-12-31')).toBe('2026-12')
  expect(shownMonth({ month: null, day: null }, '2027-01-01')).toBe('2027-01')
  expect(shownMonth({ month: '2026-11', day: null }, '2027-01-01')).toBe('2026-11')
})

test('an open day keeps the month it was opened in, else it has its own', () => {
  // The last days of November are in the grid of December.
  expect(shownMonth({ month: '2026-12', day: '2026-11-30' }, '2026-12-23')).toBe('2026-12')
  // After midnight the month of today no longer has the open day in its grid.
  expect(shownMonth({ month: null, day: '2027-01-31' }, '2027-02-01')).toBe('2027-01')
})

describe('the grid of a month', () => {
  test.each([
    // February that begins on a Monday, one that begins on a Sunday, and a leap one.
    ['2027-02', 28, '2027-02-01', '2027-02-28'],
    ['2026-02', 35, '2026-01-26', '2026-03-01'],
    ['2028-02', 35, '2028-01-31', '2028-03-05'],
    ['2026-06', 35, '2026-06-01', '2026-07-05'],
    ['2026-11', 42, '2026-10-26', '2026-12-06'],
    ['2026-12', 35, '2026-11-30', '2027-01-03'],
  ])('of %s has %i days of whole weeks', (month, count, first, last) => {
    const days = monthDays(month)
    expect([days.length, days[0], days.at(-1)]).toEqual([count, first, last])
    expect(new Set(days).size).toBe(count)
  })

  test('is one of the months beside it, over the end of the year', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(shiftMonth('2026-12', -24)).toBe('2024-12')
  })

  test('is told in Russian', () => {
    expect(monthTitle('2026-05')).toBe('Май 2026')
    expect(dayTitle('2026-12-21', '2026-12-23')).toBe('21 декабря')
    expect(dayTitle('2027-01-01', '2026-12-23')).toBe('1 января 2027')
    expect(dayTasksLabel('2026-12-21', '2026-12-23', 3)).toBe('Задачи на 21 декабря: 3 задачи')
    expect(dayTasksLabel('2026-12-21', '2026-12-23', 0)).toBe('Задачи на 21 декабря: нет')
    expect(addToDayLabel('2026-12-21', '2026-12-23')).toBe('Добавить задачу на 21 декабря')
  })
})

const { open, closeAll } = testSpaces()
// A Wednesday.
const today = '2026-12-23'
const [monday, tomorrow, friday] = ['2026-12-21', '2026-12-24', '2026-12-25']
const december = ['2026-11-30', '2027-01-03'] as const

const titles = (items: readonly { title: string }[]) => items.map(({ title }) => title)
/** The titles without a day of a period, which are the same in any of them. */
async function without(tasks: TaskSpace, period: readonly [string, string] = december) {
  const { undated, week } = await calendarOf(tasks, ...period, today)
  return { undated: titles(undated), week: titles(week) }
}
async function move(tasks: TaskSpace, id: string, day: string | null) {
  const { scheduledOn } = (await detailsOf(tasks, id))!
  return tasks.moveTask({ occurrence: id, from: scheduledOn!, to: day })
}

describe.each(['guest', accountA])('the calendar of %s', (owner) => {
  test('has the open tasks without a day apart, whatever its month', async () => {
    const tasks = open(owner)
    const project = (await tasks.createProject({ name: 'Архив' })).id
    await tasks.createTask({ title: 'Когда-нибудь', day: null })
    const done = await tasks.createTask({ title: 'Готово', day: null })
    const gone = await tasks.createTask({ title: 'Удалено', day: null })
    const parent = await tasks.createTask({ title: 'Макет', day: null })
    await tasks.createTask({ title: 'В архиве', day: null, project })
    await tasks.createTask({ title: 'Сегодня', day: today })
    await addSeries(tasks, 'Итоги', { day: today, repeat: { kind: 'weekly' } })
    await addSeries(tasks, 'Прогулка', { day: today, repeat: { kind: 'daily' } })
    await tasks.addChild(parent.taskId, { title: 'Черновик' })
    for (const { id } of [done, parent]) await tasks.setCompleted(id, true)
    await tasks.deleteTask(gone.taskId)
    await tasks.archiveProject(project)
    // A done task stays for its open subtask.
    const expected = { undated: ['Когда-нибудь', 'Макет'], week: ['Итоги'] }
    const periods = [december, ['2024-01-29', '2024-03-03'], ['2028-01-31', '2028-03-05']] as const
    for (const period of periods) expect(await without(tasks, period)).toEqual(expected)
    const { planned } = await calendarOf(tasks, ...december, today)
    expect(titles(byDay(planned).get(today)!)).toEqual(['Сегодня', 'Прогулка'])
    expect(titles(planned)).not.toContain('Итоги')
  })

  test('has this week apart only while it is open and has no day', async () => {
    const tasks = open(owner)
    const { id } = await addSeries(tasks, 'Итоги', { day: today, repeat: { kind: 'weekly' } })
    const later = ['2027-02-01', '2027-02-28'] as const
    const moved = await move(tasks, id, friday)
    // Also in the grid of a month without the days of the week, which its row is of.
    for (const period of [december, later]) expect((await without(tasks, period)).week).toEqual([])
    expect(daysOf((await calendarOf(tasks, ...december, today)).planned)).toEqual([friday])
    await tasks.undoMove(moved)
    expect((await without(tasks, later)).week).toEqual(['Итоги'])
    await tasks.setSkipped(id, true)
    for (const period of [december, later]) expect((await without(tasks, period)).week).toEqual([])
    await tasks.setCompleted(id, true)
    expect((await without(tasks, later)).week).toEqual([])
  })

  test('marks a missed day of a series on its day, without a debt', async () => {
    const tasks = open(owner)
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: { kind: 'daily' } })
    const { planned } = await calendarOf(tasks, monday, friday, today)
    expect(planned.every((item) => isInCalendar(item, false))).toBe(true)
    await tasks.setCompleted(planned[0]!.id, true)
    const marked = (await calendarOf(tasks, monday, friday, today)).planned
    expect(daysOf(marked)).toEqual([monday + ' ✓', '2026-12-22', today, tomorrow, friday])
    expect(isInCalendar(marked[0]!, false)).toBe(false)
    expect(isInCalendar(marked[0]!, true)).toBe(true)
    expect(daysOf(await itemsOf(tasks, today, 'completed'))).toEqual([monday + ' ✓'])
    expect(daysOf(await itemsOf(tasks, today, 'today'))).toEqual([today])
  })

  test('undoes a move of a one-off task with the time it lost', async () => {
    const tasks = open(owner)
    const { id } = await tasks.createTask({ title: 'Врач', day: today })
    await tasks.setSchedule(id, { day: today, plannedTime: 780 })
    const later = await move(tasks, id, friday)
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: friday, plannedTime: 780 })
    // Another time set since then stays.
    await tasks.setPlannedTime(id, 600)
    expect(await tasks.undoMove(later)).toBeNull()
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: today, plannedTime: 600 })
    await expect(tasks.undoMove(later)).rejects.toThrow(movedElsewhereProblem)
    const undated = await move(tasks, id, null)
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: null, plannedTime: null })
    await tasks.undoMove(undated)
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: today, plannedTime: 600 })
    await tasks.setCompleted(id, true)
    const { completedAt } = (await detailsOf(tasks, id))!
    await tasks.undoMove(await move(tasks, id, tomorrow))
    expect(await detailsOf(tasks, id)).toMatchObject({ completed: true, completedAt })
  })

  test('moves only where «Расписание» does', async () => {
    const tasks = open(owner)
    const walk = await addSeries(tasks, 'Прогулка', { day: today, repeat: { kind: 'daily' } })
    const review = await addSeries(tasks, 'Итоги', {
      day: today,
      repeat: { kind: 'weekly' },
      plannedTime: 540,
    })
    await expect(move(tasks, walk.id, null)).rejects.toThrow(seriesDayProblem)
    await expect(move(tasks, review.id, '2026-12-28')).rejects.toThrow(weekDayProblem)
    await move(tasks, review.id, friday)
    // A week keeps its time without a day.
    expect(await move(tasks, review.id, null)).toEqual({
      occurrence: review.id,
      from: friday,
      to: null,
    })
    expect(await detailsOf(tasks, review.id)).toMatchObject({ scheduledOn: null, plannedTime: 540 })
    const gone = { occurrence: review.id, from: friday, to: today }
    await expect(tasks.moveTask(gone)).rejects.toThrow(movedMeanwhileProblem)
    await tasks.deleteTask(walk.taskId)
    await expect(move(tasks, walk.id, friday)).rejects.toThrow('удалена')
  })

  test('takes the place the user left', async () => {
    const calendar = { month: '2027-02', day: '2027-02-28', completed: true, folded: ['week'] }
    const tasks = open(owner)
    await tasks.saveViewState({ module: 'calendar', calendar } as never)
    for (const wrong of [{ month: '2027-13' }, { day: '2027-02-29' }])
      await expect(
        tasks.saveViewState({ calendar: { ...calendar, ...wrong } } as never),
      ).rejects.toThrow('формате')
    await closeAll()
    expect(await open(owner).readViewState()).toMatchObject({ module: 'calendar', calendar })
  })
})
