import { expect, test } from 'vitest'

import { dateCaption } from './date-caption'

test('the caption above a list names the weekday and the date of today in Russian', () => {
  expect(dateCaption('2026-12-21')).toBe('понедельник, 21 декабря')
  expect(dateCaption('2026-11-20')).toBe('пятница, 20 ноября')
})
