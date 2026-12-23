import { expect, test } from 'vitest'

import { commandFailure } from './command-failure'

const failure = 'Не удалось отправить проект в архив. Повторите попытку.'

test('an active session tells what to finish before the archive', () => {
  // As Electron passes on an error of main.
  const refused = new Error(
    "Error invoking remote method 'projects:archive': Error: В проекте идёт сессия. Сначала закончите её.",
  )
  expect(commandFailure(refused, failure)).toBe('В проекте идёт сессия. Сначала закончите её.')
})

test('any other failure asks to repeat the command', () => {
  expect(commandFailure(new Error('database is locked'), failure)).toBe(failure)
})
