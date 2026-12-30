import { expect, test } from 'vitest'
import { functionWords } from './model/assistant/function-words.ts'

test('the pause tells what is being done, as far as it is known', () => {
  const wordsOf = (name: string, input?: unknown) => functionWords({ name, input })
  expect(wordsOf('find_tasks', { where: 'overdue' })).toBe('Ищу просроченные…')
  // The arguments are still being written, or name another list.
  expect(wordsOf('find_tasks')).toBe('Ищу задачи…')
  expect(wordsOf('find_tasks', { where: 'today' })).toBe('Ищу задачи…')
  expect(wordsOf('get_report', { period: 'week' })).toBe('Считаю по отчёту…')
  expect([wordsOf('teleport'), functionWords(null)]).toEqual([null, null])
})
