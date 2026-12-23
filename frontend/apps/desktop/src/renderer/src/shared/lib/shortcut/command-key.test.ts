import { expect, test } from 'vitest'

import { isCommandKey } from './command-key'

const keys = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }

test('⌘ with a letter works in a Latin and in the Russian layout', () => {
  expect(isCommandKey({ ...keys, key: 'n', code: 'KeyN' }, 'n')).toBe(true)
  expect(isCommandKey({ ...keys, key: 'т', code: 'KeyN' }, 'n')).toBe(true)
  // Dvorak has N at another place, and its B at the place of N.
  expect(isCommandKey({ ...keys, key: 'n', code: 'KeyL' }, 'n')).toBe(true)
  expect(isCommandKey({ ...keys, key: 'b', code: 'KeyN' }, 'n')).toBe(false)
  expect(isCommandKey({ ...keys, key: 'л', code: 'KeyK' }, 'k')).toBe(true)
})

test('typing N and other shortcuts with it are not it', () => {
  expect(isCommandKey({ ...keys, metaKey: false, key: 'n', code: 'KeyN' }, 'n')).toBe(false)
  expect(isCommandKey({ ...keys, shiftKey: true, key: 'N', code: 'KeyN' }, 'n')).toBe(false)
})
