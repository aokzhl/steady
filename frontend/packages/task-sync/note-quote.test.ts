import { noteQuote } from '@steady/task-sync/note-quote'
import { expect, test } from 'vitest'

const note = 'Купить масло\n**Проверить** полис ОСАГО: заканчивается 12 декабря.\n- Ещё одно'

test('the words are quoted with their line, out of the note and as it writes them', () => {
  const line = { before: 'Проверить ', words: 'полис ОСАГО', after: ': заканчивается 12 декабря.' }
  for (const words of ['полис ОСАГО', 'Полис  осаго', '**полис** ОСАГО', ' полис\nОСАГО '])
    expect(noteQuote(note, words)).toEqual(line)
  expect(noteQuote(note, 'еще одно')).toEqual({ before: '', words: 'Ещё одно', after: '' })
})

test('words the note does not have are no quote', () => {
  for (const words of ['полис КАСКО', '', '  ', 'масло.*', '(12'])
    expect(noteQuote(note, words)).toBeNull()
  expect(noteQuote(null, 'полис')).toBeNull()
})

test('words with signs are words, also over two lines', () => {
  for (const words of ['Санкт-Петербург', '123-45-67', 'и/или', '[x] {y} ^$ a|b', '\\d+'])
    expect(noteQuote(`Там ${words} и всё`, words)?.words).toBe(words)
  expect(noteQuote('Сумма (12 000 ₸) + НДС', '(12 000 ₸) + НДС')?.words).toBe('(12 000 ₸) + НДС')
  expect(noteQuote('Один\nдва три', 'один два')).toEqual({
    ...{ before: '', words: 'Один два', after: ' три' },
  })
})

test('a long line is cut between words around the found ones', () => {
  const long = 'слово '.repeat(60) + 'полис ОСАГО' + ' потом'.repeat(60)
  const { before, words, after } = noteQuote(long, 'полис ОСАГО')!
  expect(before).toMatch(/^…слово( слово)* $/)
  expect(after).toMatch(/^( потом)+…$/)
  expect([before.length <= 91, words, after.length <= 91]).toEqual([true, 'полис ОСАГО', true])
})

test('without words it is the beginning of the note', () => {
  expect(noteQuote('\n- Купить **масло**\nЕщё', null)).toEqual({
    ...{ before: 'Купить масло', words: '', after: '' },
  })
  expect(noteQuote(' \n', null)).toBeNull()
  expect(noteQuote(null, null)).toBeNull()
})
