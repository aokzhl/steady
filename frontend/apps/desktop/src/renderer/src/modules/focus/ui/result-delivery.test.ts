import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

vi.mock('@/shared/api', () => ({}))

import { ResultDeliveryNote, ResultsQueueLine } from './result-delivery'

/** The markup without its tags. */
const textOf = (markup: string) => markup.replaceAll(/<[^>]+>/g, '|').replaceAll(/\|+/g, '|')

test('a result tells in words what became of it, and only a refused one as an error', () => {
  const note = (delivery: Parameters<typeof ResultDeliveryNote>[0]['delivery']) =>
    renderToStaticMarkup(createElement(ResultDeliveryNote, { delivery }))
  expect(note({ state: 'local' })).toBe('')
  expect(note({ state: 'confirmed' })).toBe('')
  expect(note({ state: 'pending' })).toBe('<span> · Ожидает отправки</span>')
  expect(note({ state: 'signInRequired' })).toBe('<span> · Войдите для синхронизации</span>')
  expect(note({ state: 'rejected', reason: 'invalid' })).toBe(
    '<span class="text-destructive"> · Не отправлено: сервер не принял данные</span>',
  )
})

test('the queue offers to send it, or the sign-in it waits for, and is not there without one', () => {
  const line = (
    waiting: number,
    signInRequired: boolean,
    onSignIn: (() => void) | null = vi.fn(),
  ) =>
    textOf(
      renderToStaticMarkup(
        createElement(ResultsQueueLine, {
          queue: { waiting, signInRequired, refused: 1 },
          onSend: vi.fn(),
          onSignIn,
        }),
      ),
    )
  expect(line(0, false)).toBe('')
  expect(line(2, false)).toBe('|2 результата ожидают отправки|Повторить|')
  expect(line(1, true)).toBe('|1 результат ожидает отправки|Войти|')
  // In the dialog of the sign-in itself.
  expect(line(1, true, null)).toBe('|1 результат ожидает отправки|')
})
