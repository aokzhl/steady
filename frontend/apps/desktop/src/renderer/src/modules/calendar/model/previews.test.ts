import { expect, test } from 'vitest'
import { linesIn, previewsShown } from './previews'

test('a cell has as many previews as fit its height', () => {
  expect([0, 54, 75, 76, 98, 120].map(linesIn)).toEqual([1, 1, 1, 2, 3, 4])
})

test.each([
  // All of them, or one line less and «Ещё N».
  { count: 3, lines: 3, shown: 3 },
  { count: 4, lines: 3, shown: 2 },
  { count: 1, lines: 1, shown: 1 },
  { count: 2, lines: 1, shown: 0 },
  { count: 0, lines: 2, shown: 0 },
])('$count tasks in $lines lines show $shown', ({ count, lines, shown }) => {
  expect(previewsShown(count, lines)).toBe(shown)
})
