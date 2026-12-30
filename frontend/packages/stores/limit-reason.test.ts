import { expect, test } from 'vitest'
import { limitReason } from './model/assistant/limit-reason.ts'

const now = new Date(2026, 11, 29, 18, 30)

test.each([
  ['day', new Date(2026, 11, 30), 'Дневной лимит исчерпан. Ассистент снова ответит завтра.'],
  // The day of the service begins at another hour here.
  [
    'day',
    new Date(2026, 11, 30, 5),
    'Дневной лимит исчерпан. Ассистент снова ответит завтра в 05:00.',
  ],
  [
    'day',
    new Date(2026, 11, 29, 20),
    'Дневной лимит исчерпан. Ассистент снова ответит сегодня в 20:00.',
  ],
  ['month', new Date(2027, 0, 1), 'Месячный лимит исчерпан. Ассистент снова ответит 1 января.'],
] as const)('the end of the limit of a %s, %s, is told as people say it', (of, until, words) => {
  expect(limitReason({ of, until: until.toISOString() }, now)).toBe(words)
})
