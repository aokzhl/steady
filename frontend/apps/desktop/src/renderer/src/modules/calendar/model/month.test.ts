import { expect, test } from 'vitest'
import type { TaskListItem } from '@/shared/api'
import { emptyMonthNote, shownMonth } from './month'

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

test('an empty month tells whether its tasks are done or there are none', () => {
  const task = (scheduledOn: string, completed: boolean) =>
    ({ scheduledOn, completed, skipped: false, children: [] }) as unknown as TaskListItem
  const beside = task('2026-11-30', false)
  expect(emptyMonthNote([beside], '2026-12', false)).toBe('Задач в этом месяце нет')
  const done = [beside, task('2026-12-01', true)]
  expect(emptyMonthNote(done, '2026-12', false)).toBe('Открытых задач в этом месяце нет')
  expect(emptyMonthNote(done, '2026-12', true)).toBeNull()
  expect(emptyMonthNote([task('2026-12-01', false)], '2026-12', false)).toBeNull()
})
