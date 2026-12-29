import { notePlainText } from './task-note.ts'

// The words of a note a card shows for a search. `@steady/task-sync/note-quote` exports it for every client.

/** A line of a note, or the middle of a long one, with the words that answer a question; '' without them. */
export type NoteQuote = { before: string; words: string; after: string }

/** The most characters of the line on each side of the words. */
const longestSide = 90

const isSpace = (letter: string) => /\s/.test(letter)

/** As it was written by hand or by the model: another case, «е» for «ё» and other spaces are the same words. */
function find(note: string, words: string) {
  const pattern = words
    .split(/\s+/)
    .map((word) => word.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&').replace(/[её]/gi, '[её]'))
    .join('\\s+')
  return new RegExp(pattern, 'iu').exec(note)
}

const inLine = (text: string) => text.replace(/\s+/g, ' ')

/** The end of `text`, from the beginning of a word. */
function endOf(text: string) {
  if (text.length <= longestSide) return text
  const cut = text.slice(-longestSide)
  const space = [...cut].findIndex(isSpace)
  return '…' + cut.slice(space + 1)
}
function beginningOf(text: string, longest: number) {
  if (text.length <= longest) return text
  const cut = text.slice(0, longest)
  const space = cut.search(/\s\S*$/)
  return cut.slice(0, space > 0 ? space : longest) + '…'
}

/**
 * The place of `words` in the note, or its beginning for null. Null when the note has no such words, or nothing at
 * all: what a card quotes is always out of the note, whatever the model has written.
 */
export function noteQuote(note: string | null, words: string | null): NoteQuote | null {
  const text = notePlainText(note)
  if (words === null) {
    const line = text.split('\n').find((each) => each.trim() !== '')
    return line === undefined
      ? null
      : { before: beginningOf(inLine(line.trim()), 2 * longestSide), words: '', after: '' }
  }
  const asked = notePlainText(words).trim()
  const found = asked === '' ? null : find(text, asked)
  if (!found) return null
  const end = found.index + found[0].length
  const before = text.slice(text.lastIndexOf('\n', found.index - 1) + 1, found.index)
  const after = text.slice(end).split('\n')[0]!
  return {
    before: endOf(inLine(before.trimStart())),
    words: inLine(found[0]),
    after: beginningOf(inLine(after.trimEnd()), longestSide),
  }
}
