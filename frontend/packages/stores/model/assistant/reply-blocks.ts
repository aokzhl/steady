import { parseNote, type NoteSpan } from '@steady/task-sync/task-note'

export type ReplyBlock =
  | { kind: 'text'; lines: NoteSpan[][] }
  | { kind: 'bullet'; lines: NoteSpan[][] }
  | { kind: 'numbered'; start: number; lines: NoteSpan[][] }

/**
 * The text of a reply, read as a note is (ADR-0016): bold, lists and links. Everything else stays text, so
 * nothing in it loads a picture.
 */
export function replyBlocks(text: string): ReplyBlock[] {
  const blocks: ReplyBlock[] = []
  let isParted = true
  // A note marks words with these signs, and a reply does not: they stay as they are.
  for (const line of parseNote(text.replaceAll('==', '\\=='))) {
    const isEmpty = line.kind === 'text' && line.spans.every((span) => span.text.trim() === '')
    const last = blocks.at(-1)
    if (isEmpty) isParted = true
    else if (last && last.kind === line.kind && !isParted) last.lines.push(line.spans)
    else {
      const { kind, spans } = line
      blocks.push(
        kind === 'numbered'
          ? { kind, start: line.number, lines: [spans] }
          : { kind, lines: [spans] },
      )
    }
    if (!isEmpty) isParted = false
  }
  return blocks
}

/** The address of a link as the browser goes to it: letters of other alphabets that look like Latin ones show. */
export function fullAddress(address: string) {
  try {
    return new URL(address).href
  } catch {
    return address
  }
}
