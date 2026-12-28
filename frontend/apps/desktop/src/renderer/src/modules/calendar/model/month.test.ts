import { expect, test } from 'vitest'
import { emptyMonthNote } from './month'

test('an empty month tells whether its tasks are done or there are none', () => {
  expect(emptyMonthNote({ all: 0, shown: 0 })).toBe('Задач в этом месяце нет')
  expect(emptyMonthNote({ all: 1, shown: 0 })).toBe('Открытых задач в этом месяце нет')
  expect(emptyMonthNote({ all: 2, shown: 1 })).toBeNull()
})
