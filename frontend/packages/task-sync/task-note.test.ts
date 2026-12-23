import { expect, test } from 'vitest'

import {
  noteLink,
  notePlainText,
  noteProblem,
  normalNote,
  parseNote,
  writeNote,
  type NoteLine,
  type NoteSpan,
} from './model/task-note.ts'

const spansOf = (note: string) => parseNote(note)[0]!.spans

test('a note reads as lines with bold, highlighted and linked text and lists', () => {
  const note = [
    'Собрать **две версии** экрана',
    '',
    '- Проверить ==контраст==',
    '- [Бриф](https://example.com/brief?a=1)',
    '3. Третье',
    '4. ',
  ].join('\n')
  expect(parseNote(note)).toEqual([
    {
      kind: 'text',
      spans: [{ text: 'Собрать ' }, { text: 'две версии', bold: true }, { text: ' экрана' }],
    },
    { kind: 'text', spans: [] },
    { kind: 'bullet', spans: [{ text: 'Проверить ' }, { text: 'контраст', highlight: true }] },
    { kind: 'bullet', spans: [{ text: 'Бриф', link: 'https://example.com/brief?a=1' }] },
    { kind: 'numbered', number: 3, spans: [{ text: 'Третье' }] },
    { kind: 'numbered', number: 4, spans: [] },
  ])
  expect(writeNote(parseNote(note))).toBe(note)
  expect(notePlainText(note)).toBe(
    'Собрать две версии экрана\n\nПроверить контраст\nБриф\nТретье\n',
  )
})

test('formats can be together, in either order', () => {
  const both = [{ text: 'важно', bold: true, highlight: true, link: 'https://example.com' }]
  expect(spansOf('**==[важно](https://example.com)==**')).toEqual(both)
  expect(spansOf('[==**важно**==](https://example.com)')).toEqual(both)
  expect(spansOf('**a ==b** c==')).toEqual([
    { text: 'a ', bold: true },
    { text: 'b', bold: true, highlight: true },
    { text: ' c', highlight: true },
  ])
})

test.each([
  '# Заголовок',
  '> цитата *курсив* _тоже_ ~~нет~~ `код`',
  '2 ** 3 = 8',
  'x == 1',
  '**не закрыто',
  '****',
  '====',
  '[ ] купить',
  '[нет адреса]()',
  '[ссылка](javascript:alert(1))',
  '[ссылка](steady://task)',
  '[ссылка](https://example.com',
  '![рисунок](',
  '-без пробела',
  '1.без пробела',
  '  - вложенный',
  '<b>html</b> &amp;',
  'C:\\Users\\steady',
  '| a | b |',
])('«%s» is text as it is', (note) => {
  expect(spansOf(note)).toEqual([{ text: note }])
  expect(writeNote(parseNote(note))).toBe(note)
})

test('signs typed as text do not become a format', () => {
  const typed = (text: string): NoteLine[] => [{ kind: 'text', spans: [{ text }] }]
  for (const text of [
    'x==1 и y==2',
    'def f(*args, **kwargs, **other)',
    '- не список',
    '12. не список',
    '[текст](https://example.com)',
    '\\*\\*',
    'путь\\',
    '***',
    '=====',
  ])
    expect(parseNote(writeNote(typed(text)))).toEqual(typed(text))
  expect(writeNote(typed('- не список'))).toBe('\\- не список')
})

test('lines nobody changed keep their source, however it was written', () => {
  // Another order of the signs, an escape that is not needed, items all numbered 1.
  const note = '==**a**==\r\n\\- b \\. c\n1. d\n1. e\n**f****g**\n01. h\n==**a**=='
  const lines = parseNote(note)
  expect(writeNote(lines, note)).toBe(note)
  const changed = lines.with(2, { kind: 'text', spans: [{ text: 'другое' }] })
  expect(writeNote(changed, note)).toBe(note.replace('1. d', 'другое'))
})

/** Repeatable random numbers from 0 to `below`. */
function random(seed: number) {
  let state = seed
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((state / 2_147_483_648) * below)
  }
}
const pieces = '**|*|==|=|[|]|(|)|](https://a.b/c)|](x)|\\|- |1. |.|-| |я|б в|😀|#|\r|\t|1'.split(
  '|',
)

test('any text survives opening and saving', () => {
  const pick = random(1)
  for (let round = 0; round < 3_000; round += 1) {
    const note = Array.from(
      { length: pick(12) },
      () => [...pieces, '\n', '\n'][pick(pieces.length + 2)],
    ).join('')
    expect(writeNote(parseNote(note), note)).toBe(note)
    // A line never looks empty when it is not, but for an item still without text.
    parseNote(note).forEach(({ kind, spans }, index) => {
      const source = note.split('\n')[index]!.replace(/\r$/, '')
      if (kind === 'text' && source !== '') expect(spans).not.toEqual([])
    })
  }
})

test('any formatted text reads back the same', () => {
  const pick = random(2)
  const span = (): NoteSpan => ({
    text: Array.from({ length: 1 + pick(4) }, () => pieces[pick(pieces.length)])
      .join('')
      .replaceAll('\r', ''),
    ...(pick(3) === 0 ? { bold: true } : {}),
    ...(pick(3) === 0 ? { highlight: true } : {}),
    ...(pick(4) === 0 ? { link: ['https://a.b/c', 'mailto:a@b.c'][pick(2)]! } : {}),
  })
  const line = (): NoteLine => {
    const spans = Array.from({ length: pick(5) }, span)
    const kind = (['text', 'bullet', 'numbered'] as const)[pick(3)]!
    return kind === 'numbered' ? { kind, number: pick(120), spans } : { kind, spans }
  }
  const joined = (lines: NoteLine[]) =>
    lines.map(({ spans, ...rest }) => ({
      ...rest,
      // Every character with its format: how the spans are cut does not matter.
      spans: spans.flatMap(({ text, ...format }) =>
        [...text].map((sign) => JSON.stringify([sign, format])),
      ),
    }))
  for (let round = 0; round < 3_000; round += 1) {
    const lines = Array.from({ length: 1 + pick(3) }, line)
    expect(joined(parseNote(writeNote(lines)))).toEqual(joined(lines))
  }
})

test('a link takes web and mail addresses only', () => {
  expect(noteLink(' https://example.com/a?b=c#d ')).toBe('https://example.com/a?b=c#d')
  expect(noteLink('example.com/путь')).toBe('https://example.com/путь')
  expect(noteLink('localhost:3000/a')).toBe('https://localhost:3000/a')
  expect(noteLink('me@example.com')).toBe('mailto:me@example.com')
  expect(noteLink('https://ru.wikipedia.org/wiki/Фокус_(оптика)')).toBe(
    'https://ru.wikipedia.org/wiki/Фокус_%28оптика%29',
  )
  for (const text of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'два слова', 'https://'])
    expect(noteLink(text)).toBeNull()
})

test('a note has up to 50 000 characters and no NUL; one without text is none', () => {
  expect(noteProblem(null)).toBeNull()
  expect(noteProblem('😀'.repeat(50_000))).toBeNull()
  expect(noteProblem('я'.repeat(50_001))).toBe(
    'Сократите заметку до 50\u00a0000 символов. Сейчас 50\u00a0001.',
  )
  expect(noteProblem('a\0b')).toBe('Удалите из заметки недопустимый символ (NUL).')
  expect(normalNote(' \n ')).toBeNull()
  expect(normalNote(' а\n')).toBe(' а\n')
})

test('many equal lines take no longer than different ones', () => {
  const took = (note: string) => {
    const lines = parseNote(note)
    return Math.min(
      ...Array.from({ length: 5 }, () => {
        const started = performance.now()
        writeNote(lines, note)
        return performance.now() - started
      }),
    )
  }
  const count = 25_000
  const different = took(Array.from({ length: count }, (_, index) => String(index)).join('\n'))
  expect(took('я\n'.repeat(count))).toBeLessThan(different * 2)
})

test('a note of 50 000 characters is read and written at once, also of signs alone', () => {
  for (const note of [
    '- **важно** и ==ярко== [ссылка](https://example.com)\n'.repeat(960),
    '**'.repeat(25_000),
    '[](a'.repeat(12_500),
    '](a'.repeat(16_000),
    '\\'.repeat(50_000),
  ]) {
    const started = performance.now()
    expect(writeNote(parseNote(note), note)).toBe(note)
    expect(performance.now() - started).toBeLessThan(5_000)
  }
})
