import { expect, test } from 'vitest'

import { isCreateShortcut } from './create-shortcut'

const keys = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }

test('⌘N works in a Latin and in the Russian layout', () => {
  expect(isCreateShortcut({ ...keys, key: 'n', code: 'KeyN' })).toBe(true)
  expect(isCreateShortcut({ ...keys, key: 'т', code: 'KeyN' })).toBe(true)
  // Dvorak has N at another place, and its B at the place of N.
  expect(isCreateShortcut({ ...keys, key: 'n', code: 'KeyL' })).toBe(true)
  expect(isCreateShortcut({ ...keys, key: 'b', code: 'KeyN' })).toBe(false)
})

test('typing N and other shortcuts with it are not ⌘N', () => {
  expect(isCreateShortcut({ ...keys, metaKey: false, key: 'n', code: 'KeyN' })).toBe(false)
  expect(isCreateShortcut({ ...keys, shiftKey: true, key: 'N', code: 'KeyN' })).toBe(false)
})
