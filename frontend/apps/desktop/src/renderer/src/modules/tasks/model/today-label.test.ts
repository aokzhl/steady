import { expect, test } from 'vitest'

import { todayLabel } from './today-label'

test('the caption above Today names the weekday and the date in Russian', () => {
  expect(todayLabel(new Date(2026, 11, 21, 23, 30))).toBe('понедельник, 21 декабря')
  expect(todayLabel(new Date(2026, 10, 20, 9))).toBe('пятница, 20 ноября')
})
