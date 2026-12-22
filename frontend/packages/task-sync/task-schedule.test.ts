import { describe, expect, test } from 'vitest'

import type { TaskDetails, TaskSpace } from '@steady/task-sync'
import {
  enteredDay,
  monthDays,
  schedulePresets,
  typedDay,
  withDay,
  withTime,
} from './model/task-schedule.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'

const today = '2026-12-22'
const { open, closeAll } = testSpaces()

test('a typed day is read as day, month and year, or as the copied date', () => {
  expect(enteredDay('24.12.2026', today)).toBe('2026-12-24')
  expect(enteredDay('  1.2.2027 ', today)).toBe('2027-02-01')
  expect(enteredDay('2026-12-24', today)).toBe('2026-12-24')
  // A past day is a day too: the task becomes overdue.
  expect(enteredDay('01.12.2026', today)).toBe('2026-12-01')
})

test('a day without a year is the nearest one from today on', () => {
  expect(enteredDay('24.12', today)).toBe('2026-12-24')
  expect(enteredDay('22.12', today)).toBe('2026-12-22')
  expect(enteredDay('21.12', today)).toBe('2027-12-21')
  expect(enteredDay('5.1', today)).toBe('2027-01-05')
  expect(enteredDay('29.02', today)).toBe('2028-02-29')
})

test.each([
  '',
  'завтра',
  '31.02.2026',
  '29.02.2027',
  '2026-02-30',
  '24.13.2026',
  '0.12.2026',
  '24.12.26',
  '24.12.0026',
  '24/12/2026',
  '24.12.2026 09:00',
  '32.01',
])('«%s» is not a day', (text) => {
  expect(enteredDay(text, today)).toBeNull()
})

test('a day reads in the field as it is typed', () => {
  expect(typedDay('2026-12-04')).toBe('04.12.2026')
  expect(typedDay(null)).toBe('')
})

test('the presets are today, tomorrow and a week from today', () => {
  expect(schedulePresets('2026-12-28')).toEqual([
    { label: 'Сегодня', day: '2026-12-28' },
    { label: 'Завтра', day: '2026-12-29' },
    { label: 'Через неделю', day: '2027-01-04' },
  ])
})

test('a month is six weeks from Monday', () => {
  const november = monthDays('2026-11-20')
  expect(november).toHaveLength(42)
  expect([november[0], november[6], november[41]]).toEqual([
    '2026-10-26',
    '2026-11-01',
    '2026-12-06',
  ])
  // A month that begins on Monday begins the grid.
  expect(monthDays('2027-02-01')[0]).toBe('2027-02-01')
})

test('a time needs a day: it takes today, and no date takes the time away', () => {
  expect(withTime({ day: null, plannedTime: null }, 540, today)).toEqual({
    day: today,
    plannedTime: 540,
  })
  const planned = { day: '2026-12-24', plannedTime: 540 }
  expect(withTime(planned, null, today)).toEqual({ day: '2026-12-24', plannedTime: null })
  expect(withTime({ day: null, plannedTime: null }, null, today).day).toBeNull()
  expect(withDay(planned, '2026-12-25')).toEqual({ day: '2026-12-25', plannedTime: 540 })
  expect(withDay(planned, null)).toEqual({ day: null, plannedTime: null })
})

function details(tasks: TaskSpace, occurrence: string) {
  return new Promise<TaskDetails>((resolve, reject) => {
    const stop = tasks.watchTask(
      occurrence,
      (shown) => {
        stop()
        if (shown) resolve(shown)
        else reject(new Error('No such task'))
      },
      reject,
    )
  })
}

function titles(tasks: TaskSpace, list: 'today' | 'tomorrow' | 'inbox' | 'completed') {
  return new Promise<[string, string][]>((resolve, reject) => {
    const stop = tasks.watchList(
      list,
      today,
      (items) => {
        stop()
        resolve(items.map(({ title, group }) => [title, group.kind]))
      },
      reject,
    )
  })
}

describe.each(['guest', accountA])('the schedule of a task of %s', (owner) => {
  test('moves it to the list of its day, also after reopening the file', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: today })
    await tasks.setSchedule(task.id, { day: '2026-12-23', plannedTime: 540 })
    expect(await titles(tasks, 'today')).toEqual([])
    expect(await titles(tasks, 'tomorrow')).toEqual([['Позвонить врачу', 'project']])
    await closeAll()
    const reopened = open(owner)
    expect(await details(reopened, task.id)).toMatchObject({
      id: task.id,
      taskId: task.taskId,
      scheduledOn: '2026-12-23',
      plannedTime: 540,
    })
    // An open task of a past day is overdue.
    await reopened.setSchedule(task.id, { day: '2026-12-01', plannedTime: null })
    expect(await titles(reopened, 'today')).toEqual([['Позвонить врачу', 'overdue']])
    await reopened.setSchedule(task.id, { day: null, plannedTime: null })
    expect(await titles(reopened, 'today')).toEqual([])
    expect(await details(reopened, task.id)).toMatchObject({ scheduledOn: null, plannedTime: null })
  })

  test('leaves the completion and its moment as they were', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: today })
    await tasks.setCompleted(task.id, true)
    const { completedAt } = await details(tasks, task.id)
    await tasks.setSchedule(task.id, { day: '2026-12-24', plannedTime: 600 })
    expect(await details(tasks, task.id)).toMatchObject({ completed: true, completedAt })
  })

  test('takes only a real day and a time with a day', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: today })
    for (const schedule of [
      { day: '24.12.2026', plannedTime: null },
      { day: '2026-02-31', plannedTime: null },
      { day: today, plannedTime: 1440 },
      { day: null, plannedTime: 540 },
    ])
      await expect(tasks.setSchedule(task.id, schedule)).rejects.toThrow()
    expect(await details(tasks, task.id)).toMatchObject({ scheduledOn: today, plannedTime: null })
    await tasks.deleteTask(task.taskId)
    await expect(tasks.setSchedule(task.id, { day: null, plannedTime: null })).rejects.toThrow(
      'Задача удалена.',
    )
  })
})
