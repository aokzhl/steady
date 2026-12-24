import { expect, test } from 'vitest'
import type { TaskListItem } from '@/shared/api'
import { emptyMonthNote } from './month'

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
