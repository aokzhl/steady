import type { NoteLine, NoteSpan } from '@steady/task-sync'
import { noteLink, parseNote, writeNote } from '@steady/task-sync/task-note'

// The native editor of the note takes and gives HTML: a <p>, an empty <br> or a <li> for each line.
// What of it the note has no format for, such as pasted colours or headings, becomes plain text.

/** The lines the editor numbers itself: the items of a list that counts from 1 without gaps. */
function countedLines(lines: readonly NoteLine[]): Set<NoteLine> {
  const counted = new Set<NoteLine>()
  for (let from = 0; from < lines.length;) {
    let to = from
    while (lines[to]?.kind === 'numbered') to += 1
    const run = lines.slice(from, to)
    if (run.every((line, index) => line.kind === 'numbered' && line.number === index + 1))
      for (const line of run) counted.add(line)
    from = to + 1
  }
  return counted
}

/**
 * The lines as the editor shows them. It counts every list from 1, so an item with a number of its
 * own is a line of text there that begins with that number, «3. третий».
 */
function shownLines(note: string): NoteLine[] {
  const lines = parseNote(note)
  const counted = countedLines(lines)
  return lines.map((line) =>
    line.kind === 'numbered' && !counted.has(line)
      ? { kind: 'text', spans: [{ text: `${line.number}. ` }, ...line.spans] }
      : line,
  )
}

/** Where in the text of the editor the line `index` of the note ends. */
export function lineEnd(note: string, index: number): number {
  return shownLines(note)
    .slice(0, index + 1)
    .reduce((end, { spans }) => end + spans.reduce((sum, { text }) => sum + text.length, 1), -1)
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function spanHtml({ text, bold, highlight, link }: NoteSpan, marker: string) {
  let html = escapeHtml(text)
  if (link) html = `<a href="${escapeHtml(link)}">${html}</a>`
  if (highlight) html = `<span style="background-color: ${marker}">${html}</span>`
  return bold ? `<b>${html}</b>` : html
}

/** The note for the editor, its highlight in the colour `marker`, `#RRGGBBAA`. */
export function noteHtml(note: string, marker: string): string {
  const tags = { text: null, bullet: 'ul', numbered: 'ol' } as const
  let html = ''
  let list: 'ul' | 'ol' | null = null
  for (const { kind, spans } of note === '' ? [] : shownLines(note)) {
    if (tags[kind] !== list) {
      if (list) html += `</${list}>`
      list = tags[kind]
      if (list) html += `<${list}>`
    }
    const content = spans.map((span) => spanHtml(span, marker)).join('')
    html += list ? `<li>${content}</li>` : content ? `<p>${content}</p>` : '<br>'
  }
  return `<html>${html}${list ? `</${list}>` : ''}</html>`
}

const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
}

/** Android writes every letter outside ASCII as its number. */
const decode = (text: string) =>
  text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (entity, decimal, hex, name) => {
    if (name) return entities[name] ?? entity
    const code = decimal ? Number(decimal) : parseInt(hex, 16)
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity
  })

const tokens = /<(\/?)([a-z][a-z\d]*)((?:"[^"]*"|[^">])*)>|[^<]+/gi

/** The lines of the editor; only the highlights in the colours `markers` are ones of the note. */
function parseHtml(html: string, markers: readonly string[]): NoteLine[] {
  const lines: NoteLine[] = []
  let list: 'ul' | 'ol' | null = null
  let number = 0
  let line: NoteLine | null = null
  let bold = 0
  const highlights: boolean[] = []
  const links: (string | null)[] = []
  function start() {
    line =
      list === 'ul'
        ? { kind: 'bullet', spans: [] }
        : list === 'ol'
          ? { kind: 'numbered', number: (number += 1), spans: [] }
          : { kind: 'text', spans: [] }
    lines.push(line)
  }
  for (const [token, closing, name, attributes = ''] of html.matchAll(tokens)) {
    const tag = name?.toLowerCase()
    if (tag === undefined) {
      // Between the lines there is only the layout of the source.
      if (line === null && token.trim() === '') continue
      if (line === null) start()
      const link = links.findLast((address) => address !== null)
      line!.spans.push({
        text: decode(token),
        bold: bold > 0,
        highlight: highlights.includes(true),
        ...(link ? { link } : {}),
      })
    } else if (tag === 'ul' || tag === 'ol') {
      list = closing ? null : tag
      number = 0
      line = null
    } else if (tag === 'br') {
      start()
      line = null
    } else if (tag === 'b' || tag === 'strong') bold = Math.max(0, bold + (closing ? -1 : 1))
    else if (tag === 'span') {
      const color = /background-color:\s*(#[\da-f]+)/i.exec(attributes)?.[1]?.toUpperCase()
      if (closing) highlights.pop()
      else highlights.push(color !== undefined && markers.includes(color))
    } else if (tag === 'a') {
      const href = /href="([^"]*)"/i.exec(attributes)?.[1]
      if (closing) links.pop()
      else links.push(href === undefined ? null : noteLink(decode(href)))
    } else if (tag === 'p' || tag === 'li' || /^h[1-6]$/.test(tag)) {
      if (closing) line = null
      else if (line === null) start()
    }
  }
  return lines
}

const isBlank = (line: NoteLine | undefined) => line?.kind === 'text' && line.spans.length === 0

/**
 * The note with the text of the editor, which was opened with `source`. What the user did not
 * change stays as `source` has it, also the empty lines at its end, which the editor does not give
 * back.
 */
export function noteOf(html: string, source: string, markers: readonly string[]): string {
  /** The numbers `shownLines` made text. */
  const own = parseNote(source)
  const counted = countedLines(own)
  const shown = new Set(
    own.flatMap((line) => (line.kind === 'numbered' && !counted.has(line) ? [line.number] : [])),
  )
  const lines: NoteLine[] = []
  for (const line of parseHtml(html, markers)) {
    const before = lines.at(-1)
    const first = line.spans[0]
    const [marker, digits] =
      line.kind === 'text' && first && !first.bold && !first.highlight && !first.link
        ? (/^(\d{1,9})\. /.exec(first.text) ?? [])
        : []
    const number = Number(digits)
    // Such a line is an item again, and so is one the user counted on from it.
    if (
      marker &&
      (shown.has(number) || (before?.kind === 'numbered' && before.number === number - 1))
    )
      lines.push({
        kind: 'numbered',
        number,
        spans: [{ text: first!.text.slice(marker.length) }, ...line.spans.slice(1)],
      })
    else lines.push(line)
  }
  while (isBlank(lines.at(-1))) lines.pop()
  const note = writeNote(lines, source)
  return note === source.replace(/[\r\n]+$/, '') ? source : note
}
