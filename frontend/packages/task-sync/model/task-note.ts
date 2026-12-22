// The note of a task: the Markdown subset every client edits and Focus keeps as text (spec #139,
// «Заметка»; #154). One line of text is one line of the note:
//
//   **жирный**, ==выделение==, [ссылка](https://example.com)
//   - маркированный список
//   1. нумерованный список
//
// A backslash before a sign of the format makes it plain text. Anything else, such as a heading or
// a broken link, is plain text too. An editor works with `NoteLine[]` from `parseNote` and gives
// them back to `writeNote`. Pure: no database, no platform. `@steady/task-sync/task-note` exports
// it for every client.

/** A piece of a line with one format. */
export type NoteSpan = {
  text: string
  bold?: boolean
  highlight?: boolean
  /** The address of a link, see `noteLink`. */
  link?: string
}

export type NoteLine =
  | { kind: 'text'; spans: NoteSpan[] }
  | { kind: 'bullet'; spans: NoteSpan[] }
  /** An item of a numbered list with the number it shows. */
  | { kind: 'numbered'; number: number; spans: NoteSpan[] }

const longest = 50_000

/** What to correct in a note before it can be kept; null for a valid one. */
export function noteProblem(note: string | null): string | null {
  if (note === null) return null
  if (note.includes('\0')) return 'Удалите из заметки недопустимый символ (NUL).'
  // Code points, as Focus and PostgreSQL count them. There are never more of them than units.
  const length = note.length > longest ? [...note].length : 0
  if (length > longest)
    return `Сократите заметку до ${grouped(longest)} символов. Сейчас ${grouped(length)}.`
  return null
}

/** «50 000», the same on every engine. */
const grouped = (value: number) => String(value).replace(/\B(?=(\d{3})+$)/g, '\u00a0')

/** The note as it is kept: exactly as written, and null for one without any text. */
export function normalNote(text: string | null): string | null {
  return text === null || text.trim() === '' ? null : text
}

/** The note to keep; throws what to correct in an invalid one. */
export function validNote(text: string | null): string | null {
  const note = normalNote(text)
  const problem = noteProblem(note)
  if (problem) throw new Error(problem)
  return note
}

/**
 * The address to keep for a link typed or pasted as `text`: a web or mail address, `https://`
 * added to one without a scheme; null for anything else, such as a script.
 */
export function noteLink(text: string): string | null {
  const typed = text.trim()
  if (typed === '' || /[\s\\<>"]/.test(typed)) return null
  const mail = /^[^@/:]+@[^@/:]+\.[^@/:.]+$/.test(typed)
  const address = /^[a-z][a-z\d+.-]*:(?!\d+(?:[/?#]|$))/i.test(typed)
    ? typed
    : (mail ? 'mailto:' : 'https://') + typed
  return isAddress(address) ? withoutParentheses(address) : null
}

const isAddress = (url: string) => /^(?:https?:\/\/[^/?#]|mailto:[^?])/i.test(url)

/** Parentheses would end the address in the text of the note. */
const withoutParentheses = (url: string) => url.replaceAll('(', '%28').replaceAll(')', '%29')

/** The lines of a note for reading or an editor. */
export function parseNote(note: string | null): NoteLine[] {
  return (note ?? '').split('\n').map(parseLine)
}

/** The text of a note without its format, line by line, for the search and one-line previews. */
export function notePlainText(note: string | null): string {
  return parseNote(note)
    .map(({ spans }) => spans.map(({ text }) => text).join(''))
    .join('\n')
}

/**
 * The note with `lines`. The lines of `previous`, the note they were parsed from, keep their
 * source while they are not changed, so text that another client wrote differently stays as it is.
 */
export function writeNote(lines: readonly NoteLine[], previous: string | null = null): string {
  /** The sources of the lines that show the same, and how many of them are taken. */
  const sources = new Map<string, { same: string[]; taken: number }>()
  for (const source of (previous ?? '').split('\n')) {
    const key = keyOf(parseLine(source))
    const found = sources.get(key)
    if (found) found.same.push(source)
    else sources.set(key, { same: [source], taken: 0 })
  }
  return lines
    .map((line) => {
      const found = sources.get(keyOf(line))
      return found?.same[found.taken++] ?? writeLine(line)
    })
    .join('\n')
}

/** The signs a backslash makes plain text. */
const escaped = '\\*=[]-.'

const address = String.raw`(?:[^\s()\\]|\([^\s()\\]*\))+`
const tokens = new RegExp(
  // An escaped sign, a sign of the format, the end of a link with its address, or text.
  String.raw`\\([\\*=[\]\-.])|(\*\*|==|\[)|\]\((${address})\)|[^\\*=[\]]+|[^]`,
  'g',
)

type Token = { text: string; sign?: '**' | '==' | '['; address?: string }

function parseLine(source: string): NoteLine {
  // A note written on Windows ends its lines with \r\n.
  const line = source.endsWith('\r') ? source.slice(0, -1) : source
  if (line.startsWith('- ')) return { kind: 'bullet', spans: parseSpans(line.slice(2)) }
  const [marker, number] = /^(\d{1,9})\. /.exec(line) ?? []
  if (marker)
    return {
      kind: 'numbered',
      number: Number(number),
      spans: parseSpans(line.slice(marker.length)),
    }
  return { kind: 'text', spans: parseSpans(line) }
}

function parseSpans(source: string): NoteSpan[] {
  const line = [...source.matchAll(tokens)].map(([text, plain, sign, url]): Token => {
    if (plain) return { text: plain }
    if (sign) return { text, sign: sign as '**' }
    return url && isAddress(url) ? { text, address: withoutParentheses(url) } : { text }
  })
  const bold = toggles(line, '**')
  const highlight = toggles(line, '==')
  const links = linksOf(line)
  const spans: NoteSpan[] = []
  let format: Omit<NoteSpan, 'text'> = {}
  line.forEach(({ text }, index) => {
    if (bold.has(index)) format = { ...format, bold: !format.bold }
    else if (highlight.has(index)) format = { ...format, highlight: !format.highlight }
    else if (links.has(index)) {
      const { link: _ended, ...rest } = format
      const link = links.get(index)
      format = link ? { ...rest, link } : rest
    } else spans.push({ ...format, text })
  })
  const shown = tidy(spans)
  // Signs around nothing would show nothing: they are text.
  return shown.length === 0 && source !== '' ? [{ text: source }] : shown
}

/** The tokens that begin and end the format `sign`; one without a pair or around nothing is text. */
function toggles(line: Token[], sign: '**' | '=='): Set<number> {
  const paired = new Set<number>()
  let open = -1
  line.forEach((token, index) => {
    if (token.sign !== sign) return
    if (open === -1 || open === index - 1) open = index
    else {
      paired.add(open).add(index)
      open = -1
    }
  })
  return paired
}

/** The tokens that begin a link, with its address, and end it, with null. */
function linksOf(line: Token[]): Map<number, string | null> {
  const links = new Map<number, string | null>()
  let open = -1
  line.forEach(({ sign, address }, index) => {
    if (sign === '[') open = index
    if (!address) return
    if (open !== -1 && open < index - 1) links.set(open, address).set(index, null)
    open = -1
  })
  return links
}

/** The spans with only the formats that are on, neighbours of one format joined. */
function tidy(spans: readonly NoteSpan[]): NoteSpan[] {
  const joined: NoteSpan[] = []
  for (const { text: raw, bold, highlight, link } of spans) {
    // A line of the note is one line of text.
    const text = raw.replace(/[\r\n]+/g, ' ')
    if (text === '') continue
    const last = joined.at(-1)
    if (last && !last.bold === !bold && !last.highlight === !highlight && last.link === link)
      last.text += text
    else
      joined.push({
        text,
        ...(bold ? { bold } : {}),
        ...(highlight ? { highlight } : {}),
        ...(link ? { link } : {}),
      })
  }
  return joined
}

/** Tells two lines apart by what they show. */
const keyOf = (line: NoteLine) =>
  JSON.stringify([
    line.kind,
    line.kind === 'numbered' ? line.number : 0,
    tidy(line.spans).map(({ text, bold, highlight, link }) => [
      text,
      bold === true,
      highlight === true,
      link ?? '',
    ]),
  ])

function writeLine(line: NoteLine): string {
  const spans = tidy(line.spans)
  const marker = line.kind === 'bullet' ? '- ' : line.kind === 'numbered' ? `${line.number}. ` : ''
  // Most text has nothing to escape and stays as readable as it was typed.
  const plain = marker + writeSpans(spans, (text) => text)
  if (keyOf(parseLine(plain)) === keyOf(line)) return plain
  const content = writeSpans(spans, escape)
  if (line.kind !== 'text') return marker + content
  return content.replace(/^- /, '\\- ').replace(/^(\d{1,9})\. /, '$1\\. ')
}

type Part = { text: string } | { sign: string }

/** The spans in the format: bold outside, then the highlight, the link inside. */
function writeSpans(spans: NoteSpan[], write: (text: string, next: string) => string): string {
  const parts = [
    ...wrapped(spans, 'bold', '**', (bold) =>
      wrapped(bold, 'highlight', '==', (highlight) =>
        wrapped(highlight, 'link', '[', (link) => link.map(({ text }) => ({ text }))),
      ),
    ),
  ]
  // From the end: a sign is escaped by what comes after it.
  let written = ''
  for (const part of parts.reverse())
    written = ('sign' in part ? part.sign : write(part.text, written.charAt(0))) + written
  return written
}

/** Puts the signs of `format` around each run of spans that has it. */
function wrapped(
  spans: NoteSpan[],
  format: 'bold' | 'highlight' | 'link',
  sign: string,
  inner: (spans: NoteSpan[]) => Part[],
): Part[] {
  const parts: Part[] = []
  for (let from = 0; from < spans.length;) {
    const value = spans[from]![format]
    let to = from + 1
    while (to < spans.length && spans[to]![format] === value) to += 1
    const run = inner(spans.slice(from, to))
    if (value) parts.push({ sign }, ...run, { sign: format === 'link' ? `](${value})` : sign })
    else parts.push(...run)
    from = to
  }
  return parts
}

/** `text` as plain text before the sign or the text that begins with `next`. */
function escape(text: string, next: string): string {
  let written = ''
  for (let index = text.length - 1; index >= 0; index -= 1) {
    const sign = text.charAt(index)
    const after = written.charAt(0) || next
    const active =
      sign === '[' ||
      sign === ']' ||
      ((sign === '*' || sign === '=') && after === sign) ||
      (sign === '\\' && after !== '' && escaped.includes(after))
    written = (active ? '\\' : '') + sign + written
  }
  return written
}
