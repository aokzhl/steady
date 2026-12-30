import { expect, test } from 'vitest'
import { answerOrder } from './model/assistant/answer-order.ts'

test('a report shows under the words that tell what it means', () => {
  expect(answerOrder(['other', 'report', 'text'], false)).toEqual([0, 2, 1])
  expect(answerOrder(['text', 'report', 'report', 'text', 'other'], true)).toEqual([0, 3, 1, 2, 4])
  // Until they come it waits, and without any it shows all the same.
  expect(answerOrder(['report'], true)).toEqual([])
  expect(answerOrder(['report', 'other'], false)).toEqual([1, 0])
})
