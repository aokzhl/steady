import { expect, test } from 'vitest'

import { signOutWarning, switchesAccount } from './model/delivery-note.ts'

test('signing in from a closed session switches account only for another email than its own', () => {
  // sso finds the account by its email trimmed and case-folded.
  expect(switchesAccount('a@example.test', ' A@Example.TEST ')).toBe(false)
  expect(switchesAccount('a@example.test', 'b@example.test')).toBe(true)
})

test('leaving an account warns while its changes wait or their count is unknown', () => {
  expect(signOutWarning(0, 'a@example.test')).toBeNull()
  expect(signOutWarning(2, 'a@example.test')).toMatch(/снова войдёте в аккаунт a@example\.test/)
  expect(signOutWarning(null, null)).toMatch(/снова войдёте в этот аккаунт/)
})
