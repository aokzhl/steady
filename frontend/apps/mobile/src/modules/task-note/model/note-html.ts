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

/** The text of a line as the editor gives it, which keeps zero-width spaces to itself. */
const textOf = ({ spans }: NoteLine) => shown(spans.map(({ text }) => text).join(''))
const shown = (text: string) => text.replaceAll('\u200b', '')

/** Where in the text of the editor the highlights are that have another colour of `markers` than `marker`. */
export function otherHighlights(html: string, markers: readonly string[], marker: string) {
  const ranges: { start: number; end: number }[] = []
  let at = 0
  const others = markers.filter((color) => color !== marker)
  for (const { spans } of parseHtml(html, others)) {
    for (const { text, highlight } of spans) {
      const end = at + shown(text).length
      const last = ranges.at(-1)
      if (highlight && last?.end === at) last.end = end
      else if (highlight) ranges.push({ start: at, end })
      at = end
    }
    at += 1
  }
  return ranges
}

/** How long the text of the editor is that gives `html`. */
export const textLength = (html: string) => parseHtml(html, []).map(textOf).join('\n').length

/** `html` with every highlight in the colour `marker` instead of another of `markers`. */
export const withMarker = (html: string, markers: readonly string[], marker: string) =>
  html.replace(/<span[^>]*>/gi, (tag) =>
    tag.replace(/#[\da-f]+/gi, (color) => (markers.includes(color.toUpperCase()) ? marker : color)),
  )

/** One line the editor was opened with: the note's own source and how the editor gives it back. */
type OpenedLine = {
  source: string
  /** The line as the note has it. */
  own: NoteLine
  /** Tells the line the editor gives while the user has not changed it. */
  key: string
}

/** What the editor was opened with, to tell what the user changed. */
export type OpenedNote = {
  source: string
  /** The first HTML the editor gave, before the user could change it; null until it is known. */
  html: string | null
  lines: OpenedLine[]
  /** The numbers of items that the editor shows as text, see `shownLines`. */
  numbers: ReadonlySet<number>
}

const keyOf = (line: NoteLine) => JSON.stringify(line)

/**
 * The note `source` as opened in the editor. With `html`, the first text the editor gave for it,
 * a line is known by what the editor made of it, such as a link it does not take.
 */
export function openedNote(
  source: string,
  markers: readonly string[],
  html: string | null = null,
): OpenedNote {
  const own = parseNote(source)
  const counted = countedLines(own)
  const given = parseHtml(html ?? noteHtml(source, markers[0]!), markers)
  const sources = source.split('\n')
  return {
    source,
    html,
    lines: own.map((line, index) => ({
      source: sources[index]!,
      own: line,
      // The editor does not give back the last empty lines.
      key: keyOf(given[index] ?? line),
    })),
    numbers: new Set(
      own.flatMap((line) => (line.kind === 'numbered' && !counted.has(line) ? [line.number] : [])),
    ),
  }
}

/**
 * `line` as an item of the note, if it is one the editor shows as text: its number is one the note
 * had, or the user counted on from the item `before`.
 */
function asItem(line: NoteLine, before: NoteLine | undefined, numbers: ReadonlySet<number>) {
  const first = line.spans[0]
  if (line.kind !== 'text' || !first || first.bold || first.highlight || first.link) return line
  const [marker, digits] = /^(\d{1,9})\. /.exec(first.text) ?? []
  const number = Number(digits)
  if (
    !marker ||
    !(numbers.has(number) || (before?.kind === 'numbered' && before.number === number - 1))
  )
    return line
  return {
    kind: 'numbered' as const,
    number,
    spans: [{ ...first, text: first.text.slice(marker.length) }, ...line.spans.slice(1)],
  }
}

/** The sources of `lines` of the editor: a line the user did not change keeps its own. */
function sourcesOf(lines: readonly NoteLine[], opened: OpenedNote): string[] {
  const unchanged = new Map<string, OpenedLine[]>()
  for (const line of opened.lines) {
    const same = unchanged.get(line.key)
    if (same) same.push(line)
    else unchanged.set(line.key, [line])
  }
  let before: NoteLine | undefined
  return lines.map((line) => {
    const same = unchanged.get(keyOf(line))?.shift()
    before = same ? same.own : asItem(line, before, opened.numbers)
    return same ? same.source : writeNote([before])
  })
}

/**
 * The note with the text of the editor `html`, the source it was opened with if nothing changed, and
 * `follow` for the changes that the editor tells only the plain text of.
 */
export function readHtml(html: string, opened: OpenedNote, markers: readonly string[]) {
  const lines = parseHtml(html, markers)
  const sources = sourcesOf(lines, opened)
  const last = sources.findLastIndex((source) => source.trimEnd() !== '')
  const written = sources.slice(0, last + 1).join('\n')
  // The theme may have changed while the note is open.
  const plain = (given: string) => withMarker(given, markers, markers[0]!)
  const same =
    (opened.html !== null && plain(html) === plain(opened.html)) ||
    written === opened.source.replace(/[\r\n]+$/, '')
  const note = same ? opened.source : written
  return { note, follow: () => followed(note, lines, sources, opened) }
}

export const noteOf = (html: string, opened: OpenedNote, markers: readonly string[]) =>
  readHtml(html, opened, markers).note

/** The spans whose text became `text`: what is left of them keeps its format. */
function retyped(spans: readonly NoteSpan[], text: string): NoteSpan[] {
  const was = spans.map((span) => span.text).join('')
  const most = Math.min(was.length, text.length)
  let start = 0
  while (start < most && was[start] === text[start]) start += 1
  let end = 0
  while (end < most - start && was.at(-1 - end) === text.at(-1 - end)) end += 1
  const typed = text.slice(start, text.length - end)
  const next: NoteSpan[] = []
  let at = 0
  let inserted = false
  for (const span of spans) {
    const from = at
    at += span.text.length
    const head = span.text.slice(0, Math.max(0, start - from))
    const tail = span.text.slice(Math.max(0, was.length - end - from))
    // The typed text goes on in the format it follows.
    const here = !inserted && at >= start
    if (here) inserted = true
    next.push({ ...span, text: head + (here ? typed : '') + tail })
  }
  return inserted ? next : [...next, { text: typed }]
}

/** The editor may or may not give the last empty lines. */
function withoutLastEmpty(texts: string[]) {
  const last = texts.findLastIndex((text) => text !== '')
  return texts.slice(0, last + 1)
}

/** Follows the note `source` as it is opened, before the editor has given its HTML. */
export const followedText = (source: string, opened: OpenedNote) =>
  followed(source, shownLines(source), source.split('\n'), opened)

/**
 * Follows a note that the editor tells only the plain text of: the changed lines take the new text,
 * their format as far as it can be told, until the HTML of the editor is read. `lines` are the ones
 * the editor shows, and `sources` what the note has for them.
 */
function followed(note: string, lines: NoteLine[], sources: string[], opened: OpenedNote) {
  let given = note
  let texts = withoutLastEmpty(lines.map(textOf))
  lines = lines.slice(0, texts.length)
  sources = sources.slice(0, texts.length)
  return (text: string): string => {
    const next = withoutLastEmpty(shown(text).split('\n'))
    const most = Math.min(texts.length, next.length)
    let head = 0
    while (head < most && texts[head] === next[head]) head += 1
    let tail = 0
    while (tail < most - head && texts.at(-1 - tail) === next.at(-1 - tail)) tail += 1
    if (head + tail === next.length && next.length === texts.length) return given
    const changed: NoteLine[] = []
    for (let index = head; index < next.length - tail; index += 1) {
      const was = index < lines.length - tail ? lines[index] : undefined
      const before = changed.at(-1) ?? lines[head - 1]
      changed.push(
        was
          ? { ...was, spans: retyped(was.spans, next[index]!) }
          : // A new line goes on with the list it follows.
            before?.kind === 'numbered'
            ? { kind: 'numbered', number: before.number + 1, spans: [{ text: next[index]! }] }
            : { kind: before?.kind ?? 'text', spans: [{ text: next[index]! }] },
      )
    }
    const put = <Item>(items: Item[], middle: Item[]) => [
      ...items.slice(0, head),
      ...middle,
      ...items.slice(items.length - tail),
    ]
    let before: NoteLine | undefined = lines[head - 1]
    sources = put(
      sources,
      changed.map((line) => writeNote([(before = asItem(line, before, opened.numbers))])),
    )
    lines = put(lines, changed)
    texts = put(texts, next.slice(head, next.length - tail))
    given = sources.join('\n')
    return given
  }
}
