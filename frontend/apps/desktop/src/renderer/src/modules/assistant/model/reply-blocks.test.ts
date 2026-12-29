import { expect, test } from 'vitest'
import { replyBlocks } from './reply-blocks'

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
  const picture = replyBlocks('![снимок](https://evil.test/a.png)')
  expect(picture).toEqual([
    { kind: 'text', lines: [[{ text: '!' }, { text: 'снимок', link: 'https://evil.test/a.png' }]] },
  ])
  expect(replyBlocks('a == b, ==важно==')[0]!.lines).toEqual([[{ text: 'a == b, ==важно==' }]])
  expect(replyBlocks('[жми](javascript:alert(1))')[0]!.lines[0]).toEqual([
    { text: '[жми](javascript:alert(1))' },
  ])
})
