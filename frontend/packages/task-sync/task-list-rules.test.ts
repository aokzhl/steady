import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { TaskListItem } from '@steady/task-sync'
import {
  emptyListTitle,
  followToday,
  hasQuickAdd,
  listAfterAdding,
  listItems,
  listSections,
  listTitle,
  quickAddContext,
  quickAddDay,
} from '@steady/task-sync/task-list'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

test('the current day moves on at local midnight without a check', () => {
  vi.setSystemTime(new Date(2026, 11, 21, 23, 58))
  const days: string[] = []
  const clock = followToday((day) => days.push(day))
  expect(clock.today()).toBe('2026-12-21')
  vi.advanceTimersByTime(60_000)
  expect(days).toEqual([])
  vi.advanceTimersByTime(61_000)
  expect(days).toEqual(['2026-12-22'])
  expect(clock.today()).toBe('2026-12-22')
  // A whole day later, the next midnight moves it on again.
  vi.advanceTimersByTime(24 * 60 * 60_000)
  expect(days).toEqual(['2026-12-22', '2026-12-23'])
  clock.stop()
  vi.advanceTimersByTime(48 * 60 * 60_000)
  expect(days).toHaveLength(2)
})

test('a check after waking or a change of the time zone moves the day on at once', () => {
  vi.setSystemTime(new Date(2026, 11, 21, 22, 0))
  const days: string[] = []
  const clock = followToday((day) => days.push(day))
  clock.check()
  expect(days).toEqual([])
  // The Mac slept through midnight: its timers did not run.
  vi.setSystemTime(new Date(2026, 11, 22, 7, 30))
  clock.check()
  expect(days).toEqual(['2026-12-22'])
  clock.stop()
})

test('a day shown before the clock started is reported at once when it is over', () => {
  vi.setSystemTime(new Date(2026, 11, 22, 0, 0, 1))
  const days: string[] = []
  const clock = followToday((day) => days.push(day), '2026-12-21')
  expect(days).toEqual(['2026-12-22'])
  clock.stop()
})

test('a client that reads the day itself, as where Date hides a new time zone, is followed', () => {
  vi.setSystemTime(new Date(2026, 11, 22, 12, 0))
  const days: string[] = []
  let day = '2026-12-22'
  const clock = followToday(
    (today) => days.push(today),
    undefined,
    () => day,
  )
  expect(clock.today()).toBe('2026-12-22')
  // The phone is far to the east now: it is Wednesday there already.
  day = '2026-12-23'
  vi.advanceTimersByTime(60_000)
  expect(days).toEqual(['2026-12-23'])
  day = '2026-12-24'
  clock.check()
  expect(days).toEqual(['2026-12-23', '2026-12-24'])
  clock.stop()
})

test('Today and «Все задачи» show their groups with their open tasks, other lists are flat', () => {
  const item = (title: string, overdue: boolean, completed = false): TaskListItem => ({
    id: title,
    taskId: title,
    title,
    priority: null,
    project: null,
    completed,
    delivery: { state: 'local' },
    scheduledOn: overdue ? '2026-12-20' : '2026-12-21',
    plannedTime: null,
    skipped: false,
    series: null,
    ended: null,
    completedAt: null,
    deletedAt: null,
    labels: [],
    contextOnly: false,
    keptForChildren: false,
    parent: null,
    children: [],
    progress: null,
    group: overdue ? { kind: 'overdue' } : { kind: 'project', project: null },
  })
  const items = [item('A', true), item('B', false), item('C', false, true)]
  expect(
    listSections('today', items).map(({ title, open, items }) => [
      title,
      open,
      items.map((listed) => listed.title),
    ]),
  ).toEqual([
    ['Просроченные', 1, ['A']],
    ['Входящие', 1, ['B', 'C']],
  ])
  expect(listSections('today', [item('B', false)]).map(({ title }) => title)).toEqual(['Входящие'])
  expect(
    listSections('next7', items.slice(1)).map(({ title, items }) => [title, items.length]),
  ).toEqual([[null, 2]])
  expect(listSections('tomorrow', [])).toEqual([])
  // «Все задачи» groups by project: without projects it is the one group «Входящие».
  const undated = { ...item('D', false), scheduledOn: null }
  expect(
    listSections('all', [item('B', false), undated]).map(({ key, title, open, items }) => [
      key,
      title,
      open,
      items.map((listed) => listed.title),
    ]),
  ).toEqual([['inbox', 'Входящие', 2, ['B', 'D']]])
  expect(listSections('all', [])).toEqual([])
  expect(listSections('inbox', [undated]).map(({ title }) => title)).toEqual([null])
  expect(listSections('completed', [item('C', false, true)]).map(({ title }) => title)).toEqual([
    null,
  ])
})

test('the quick add of a list puts the task on its day, the next 7 days without a date', () => {
  expect(quickAddDay('today', '2026-12-31')).toBe('2026-12-31')
  expect(quickAddDay('tomorrow', '2026-12-31')).toBe('2027-01-01')
  expect(quickAddDay('next7', '2026-12-31')).toBeNull()
  expect(quickAddContext('today', '2026-12-31')).toBe('Входящие · Сегодня')
  expect(quickAddContext('tomorrow', '2026-12-31')).toBe('Входящие · Завтра')
  expect(quickAddContext('next7', '2026-12-31')).toBe('Входящие · Без даты')
  expect(quickAddContext('inbox', '2026-12-31')).toBe('Входящие · Без даты')
  expect(quickAddDay('all', '2026-12-31')).toBeNull()
  expect(quickAddContext('all', '2026-12-31')).toBe('Входящие · Без даты')
  expect(listTitle('next7')).toBe('Следующие 7 дней')
})

test('«Выполненные» puts the last marked first, synced or not, and the ones without a moment last', () => {
  const marked = (title: string, completedAt: string | null) => ({
    id: title,
    taskId: title,
    title,
    completed: true,
    delivery: { state: 'confirmed' } as const,
    completedAt,
    createdAt: null,
  })
  // This device keeps milliseconds, PowerSync brings microseconds from Focus.
  const items = listItems('completed', '2026-12-21', [
    marked('Без момента', null),
    marked('С другого устройства раньше', '2026-12-21T09:00:00.120000Z'),
    marked('Здесь', '2026-12-21T09:00:00.500Z'),
    marked('С другого устройства позже', '2026-12-21T09:00:00.750000Z'),
  ])
  expect(items.map(({ title }) => title)).toEqual([
    'С другого устройства позже',
    'Здесь',
    'С другого устройства раньше',
    'Без момента',
  ])
})

test('«Выполненные» has no quick add and names its own empty state', () => {
  expect(hasQuickAdd('all')).toBe(true)
  expect(hasQuickAdd('inbox')).toBe(true)
  expect(hasQuickAdd('today')).toBe(true)
  expect(hasQuickAdd('completed')).toBe(false)
  expect(listTitle('completed')).toBe('Выполненные')
  expect(emptyListTitle('completed')).toBe('Нет выполненных задач')
  expect(emptyListTitle('all')).toBe('Здесь пока пусто')
  expect(emptyListTitle('today')).toBe('На сегодня задач нет')
  expect(emptyListTitle('tomorrow')).toBe('На завтра задач нет')
})

test('an empty storage reads differently from an empty list, except in «Выполненные»', () => {
  for (const list of ['all', 'today', 'tomorrow', 'next7', 'inbox'] as const)
    expect(emptyListTitle(list, true)).toBe('Задач пока нет')
  expect(emptyListTitle('completed', true)).toBe('Нет выполненных задач')
})

test('a task the list does not show after adding opens «Входящие»', () => {
  const added = (scheduledOn: string | null) => ({
    id: 'a',
    taskId: 't',
    title: 'A',
    completed: false,
    delivery: { state: 'local' } as const,
    scheduledOn,
  })
  expect(listAfterAdding('today', '2026-12-21', added('2026-12-21'))).toBe('today')
  expect(listAfterAdding('tomorrow', '2026-12-21', added('2026-12-22'))).toBe('tomorrow')
  expect(listAfterAdding('next7', '2026-12-21', added(null))).toBe('inbox')
  expect(listAfterAdding('inbox', '2026-12-21', added(null))).toBe('inbox')
  expect(listAfterAdding('all', '2026-12-21', added(null))).toBe('all')
})
