import { expect, test } from 'vitest'
import { parseNote, writeNote } from '@steady/task-sync/task-note'
import { documentOf, linesOf } from './note-document'
import { noteSchema } from './note-format'

/** The note as it is after opening it in the editor and saving it. */
function reopened(note: string) {
  const document = noteSchema.nodeFromJSON(documentOf(parseNote(note)))
  document.check()
  return writeNote(linesOf(document), note)
}

test.each([
  '',
  '\n\n',
  'Собрать **две версии**\n- Проверить ==контраст==\n- [Бриф](https://example.com)\n\nПотом',
  '**==[всё сразу](mailto:a@example.com)==** и нет',
  '3. три\n4. четыре\n7. семь\n1. заново\n- пункт\n1. один\n1. и ещё один',
  '# Заголовок\n> цитата\n```\nкод == **\n```\n| a | b |\n- [ ] дело\n  - вложенный',
  '- \n1. \n==**a**== \\_ [x](javascript:alert(1)) 2 ** 3\r\nконец',
  '0. ноль\n999999999. много\n2026. Год',
])('the editor keeps the note %j as it is', (note) => {
  expect(reopened(note)).toBe(note)
})

test('the neighbours of one list are its items, and a new number begins another list', () => {
  const { content } = documentOf(parseNote('- а\n- б\n1. в\n2. г\n5. д\nтекст'))
  expect(content!.map(({ type, attrs, content }) => [type, attrs?.start, content?.length])).toEqual(
    [
      ['bulletList', undefined, 2],
      ['orderedList', 1, 2],
      ['orderedList', 5, 1],
      ['paragraph', undefined, 1],
    ],
  )
})

test('an item put between two others numbers them anew', () => {
  const note = '1. а\n2. б'
  const document = documentOf(parseNote(note))
  const [list] = document.content!
  list!.content!.splice(1, 0, {
    type: 'listItem',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'новый' }] }],
  })
  expect(writeNote(linesOf(noteSchema.nodeFromJSON(document)), note)).toBe('1. а\n2. новый\n3. б')
})
