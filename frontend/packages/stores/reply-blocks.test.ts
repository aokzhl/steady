import { expect, test } from 'vitest'
import { fullAddress, replyBlocks } from './model/assistant/reply-blocks.ts'

test('the lines of a list stand together, and empty lines part the paragraphs', () => {
  const text = 'Вот **две**:\n- Одна\n- Вторая\n\n3. Начните\n4. Закончите\n\nДальше\nСразу ниже'
  expect(replyBlocks(text)).toEqual([
    { kind: 'text', lines: [[{ text: 'Вот ' }, { text: 'две', bold: true }, { text: ':' }]] },
    { kind: 'bullet', lines: [[{ text: 'Одна' }], [{ text: 'Вторая' }]] },
    { kind: 'numbered', start: 3, lines: [[{ text: 'Начните' }], [{ text: 'Закончите' }]] },
    { kind: 'text', lines: [[{ text: 'Дальше' }], [{ text: 'Сразу ниже' }]] },
  ])
})

test('a picture is only a link, a script is not even that, and signs of a note stay signs', () => {
  const link = 'https://evil.test/a.png'
  expect(replyBlocks(`![снимок](${link})`)).toEqual([
    { kind: 'text', lines: [[{ text: 'снимок', link }]] },
  ])
  expect(replyBlocks(`Вот ![он](${link})! **Ура!**[Дальше](${link})`)[0]!.lines[0]).toEqual([
    ...[{ text: 'Вот ' }, { text: 'он', link }, { text: '! ' }],
    ...[
      { text: 'Ура!', bold: true },
      { text: 'Дальше', link },
    ],
  ])
  expect(replyBlocks('a == b, ==важно==')[0]!.lines).toEqual([[{ text: 'a == b, ==важно==' }]])
  expect(replyBlocks('[жми](javascript:alert(1))')[0]!.lines[0]).toEqual([
    { text: '[жми](javascript:alert(1))' },
  ])
})

test('an address that only looks like another one shows so', () => {
  expect(fullAddress('https://аpple.com/x')).toBe('https://xn--pple-43d.com/x')
  expect(fullAddress('mailto:a@example.com')).toBe('mailto:a@example.com')
})
