import { expect, test } from 'vitest'

import {
  awaitsChoice,
  deliveryNote,
  signOutWarning,
  switchesAccount,
} from './model/delivery-note.ts'

test('a time conflict reads like the completion ones and leaves the completion free', () => {
  const time = { state: 'conflict', group: 'schedule' } as const
  expect(deliveryNote(time)).toBe('Конфликт: на сервере другое расписание')
  expect(awaitsChoice(time)).toBe(false)
  expect(deliveryNote({ state: 'conflict', confirmed: true })).toBe(
    'Конфликт: на сервере задача выполнена',
  )
  expect(awaitsChoice({ state: 'conflict', confirmed: true })).toBe(true)
  // A refused change of the schedule keeps its note but not the completion.
  const refusedTime = { state: 'rejected', reason: 'invalid', group: 'schedule' } as const
  expect(deliveryNote(refusedTime)).toBe('Не отправлено: сервер не принял данные')
  expect(awaitsChoice(refusedTime)).toBe(false)
  expect(awaitsChoice({ state: 'rejected', reason: 'refused' })).toBe(true)
})

test('a conflict of the title or the priority names the field and leaves the completion free', () => {
  const title = { state: 'conflict', group: 'title' } as const
  expect(deliveryNote(title)).toBe('Конфликт: на сервере другое название')
  expect(awaitsChoice(title)).toBe(false)
  const priority = { state: 'conflict', group: 'priority' } as const
  expect(deliveryNote(priority)).toBe('Конфликт: на сервере другой приоритет')
  expect(awaitsChoice(priority)).toBe(false)
  expect(awaitsChoice({ state: 'rejected', reason: 'refused', group: 'title' })).toBe(false)
})

test('a conflict of the deletion says what Focus holds and leaves the task free to restore', () => {
  const deleted = { state: 'conflict', group: 'deleted', deleted: true } as const
  expect(deliveryNote(deleted)).toBe('Конфликт: на сервере задача удалена')
  expect(deliveryNote({ ...deleted, deleted: false })).toBe(
    'Конфликт: на сервере задача не удалена',
  )
  expect(awaitsChoice(deleted)).toBe(false)
})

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
