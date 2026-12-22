import {
  followedText,
  lineEnd,
  noteHtml,
  noteOf,
  openedNote,
} from '@/modules/tasks/model/note-html'

// The HTML below is what the native editor of each platform gave for these notes on a device.

const light = '#F2C14E70'
const dark = '#D8AA6452'
const markers = [light, dark]
const note = (html: string, source = '') => noteOf(html, openedNote(source, markers), markers)

test('the note becomes the lines of the editor', () => {
  expect(
    noteHtml(
      'Собрать **две версии**\n\n- Проверить ==контраст==\n- \n1. раз\n2. два\n[макет](https://example.com/?a=1&b=2) <b>',
      light,
    ),
  ).toBe(
    '<html><p>Собрать <b>две версии</b></p><br>' +
      '<ul><li>Проверить <span style="background-color: #F2C14E70">контраст</span></li><li></li></ul>' +
      '<ol><li>раз</li><li>два</li></ol>' +
      '<p><a href="https://example.com/?a=1&amp;b=2">макет</a> &lt;b&gt;</p></html>',
  )
  expect(noteHtml('', light)).toBe('<html></html>')
})

test('the text of the iOS editor becomes the note', () => {
  expect(
    note(
      '<html>\n<p>до <b>жир</b><span style="background-color: #F2C14E70;"><b>оба</b>марк</span></p>\n<br>\n<ul>\n<li>раз</li>\n<li></li>\n</ul>\n<ol>\n<li>первый</li>\n<li>второй</li>\n</ol>\n<p>nbsp&nbsp;тут &lt;b&gt; "кав" &amp;amp;</p>\n</html>',
    ),
  ).toBe(
    'до **жир==оба==**==марк==\n\n- раз\n- \n1. первый\n2. второй\nnbsp\u00a0тут <b> "кав" &amp;',
  )
  expect(note('<html>\n<p></p>\n</html>')).toBe('')
})

test('the text of the Android editor becomes the note', () => {
  expect(
    note(
      '<html>\n<p>&#1072; <b>&#1078;</b> &#128104;&#8205;&#128105; <a href="https://example.com/a?b=1&amp;c=2">&#1089;</a>&#9;x</p>\n</html>',
    ),
  ).toBe('а **ж** 👨\u200d👩 [с](https://example.com/a?b=1&c=2)\tx')
  expect(note('<html>\n</html>')).toBe('')
})

test('signs of the format typed as text stay text', () => {
  expect(note('<html><p>- не список</p><p>**зв** ==р==</p><p>2026. Итоги</p></html>')).toBe(
    '\\- не список\n\\**зв\\** \\==р\\==\n2026\\. Итоги',
  )
})

test('pasted formats the note does not have become plain text', () => {
  expect(
    note(
      '<html><h1>Заголовок</h1><p><i>курсив</i> <span style="background-color: #FFFFFF;">фон</span> <span style="background-color: #D8AA6452;">маркер</span> <a href="javascript:alert(1)">скрипт</a></p><blockquote><p>цитата</p></blockquote></html>',
    ),
  ).toBe('Заголовок\nкурсив фон ==маркер== скрипт\nцитата')
})

test('a numbered list keeps its own numbers, which the editor cannot count', () => {
  const source = '3. третий\n4. **четвёртый**\nтекст'
  expect(noteHtml(source, light)).toBe(
    '<html><p>3. третий</p><p>4. <b>четвёртый</b></p><p>текст</p></html>',
  )
  expect(note(noteHtml(source, light), source)).toBe(source)
  // The user counts on.
  expect(
    note(
      '<html><p>3. третий</p><p>4. <b>четвёртый</b></p><p>5. пятый</p><p>7. текст</p></html>',
      source,
    ),
  ).toBe('3. третий\n4. **четвёртый**\n5. пятый\n7\\. текст')
})

test.each([
  'обычный',
  '  два  пробела  \n\n\nконец',
  'пустые в конце\n\n',
  '__не наш__ формат **жирный**\r\n# заголовок\r\n[битая](ссылка',
  '- раз\n- два\n\n1. а\n2. б',
  '1. а\n1. а\n5. б',
  '\\- знак',
  '',
])('opening %j changes nothing', (source) => {
  expect(note(noteHtml(source, dark), source)).toBe(source)
  // The editor does not give back the last empty lines.
  expect(note(noteHtml(source, dark).replace(/(<br>)+<\/html>$/, '</html>'), source)).toBe(source)
})

test('the caret goes to the end of the line of the note', () => {
  const source = 'раз **два**\n- [три](https://example.com)\n\n7. семь'
  expect([0, 1, 2, 3].map((index) => lineEnd(source, index))).toEqual([7, 11, 12, 20])
})

test('what the editor gave first for a note is no change of it', () => {
  const source = '[a](https://example.com/"b")\nдва\n\n'
  const first = '<html>\n<p>a</p>\n<p>два</p>\n</html>'
  const opened = openedNote(source, markers, first)
  expect(noteOf(first, opened, markers)).toBe(source)
  expect(noteOf('<html>\n<p>a</p>\n<p>три</p>\n</html>', opened, markers)).toBe(
    '[a](https://example.com/"b")\nтри',
  )
})

test('a note is followed by its text, and the changed line keeps its formats', () => {
  const source = 'Собрать **две версии** экрана\n- раз\n1. а\n2. б\n\n7. семь\n\n'
  const follow = () => followedText(source, openedNote(source, markers))
  const lines = ['Собрать две версии экрана', 'раз', 'а', 'б', '', '7. семь']
  const typed = (change: (lines: string[]) => void) => {
    const next = [...lines]
    change(next)
    return follow()(next.join('\n'))
  }
  expect(typed(() => {})).toBe(source)
  expect(typed((next) => (next[0] = 'Собрать две новые версии экрана'))).toBe(
    'Собрать **две новые версии** экрана\n- раз\n1. а\n2. б\n\n7. семь',
  )
  expect(typed((next) => (next[0] = 'Собрать экрана'))).toBe(
    'Собрать экрана\n- раз\n1. а\n2. б\n\n7. семь',
  )
  expect(typed((next) => next.splice(2, 0, 'два'))).toBe(
    'Собрать **две версии** экрана\n- раз\n- два\n1. а\n2. б\n\n7. семь',
  )
  expect(typed((next) => (next[5] = '7. восемь **'))).toBe(
    'Собрать **две версии** экрана\n- раз\n1. а\n2. б\n\n7. восемь **',
  )
  expect(typed((next) => next.splice(0, 6))).toBe('')
  // One change after another.
  const following = follow()
  following('Собрать две версии экрана\nраз и')
  expect(following('Собрать две версии экрана!\nраз и два')).toBe(
    'Собрать **две версии** экрана!\n- раз и два',
  )
})
