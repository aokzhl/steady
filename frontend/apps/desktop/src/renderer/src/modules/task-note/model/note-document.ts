import type { JSONContent } from '@tiptap/core'
import type { Node } from '@tiptap/pm/model'
import type { NoteLine, NoteSpan } from '@steady/task-sync/task-note'

// The note between its lines, as the package reads and writes them, and the document of the
// editor, whose paragraphs and list items are these lines.

/** The largest number of an item: the format reads up to nine digits. */
const lastNumber = 999_999_999

const spanOf = (node: Node): NoteSpan => {
  const mark = (name: string) => node.marks.find(({ type }) => type.name === name)
  const link = mark('link')?.attrs.href as string | undefined
  return {
    text: node.text ?? '',
    ...(mark('bold') ? { bold: true } : {}),
    ...(mark('highlight') ? { highlight: true } : {}),
    ...(link ? { link } : {}),
  }
}

/** A paragraph never changes in place, so typing in a long note reads only the changed one anew. */
const read = new WeakMap<Node, NoteSpan[]>()

function spansOf(paragraph: Node): NoteSpan[] {
  let spans = read.get(paragraph)
  if (!spans) {
    spans = []
    for (const node of paragraph.children) spans.push(spanOf(node))
    read.set(paragraph, spans)
  }
  return spans
}

/** The lines of the document of the editor. */
export function linesOf(document: Node): NoteLine[] {
  const lines: NoteLine[] = []
  document.forEach((block) => {
    if (block.type.name === 'paragraph') {
      lines.push({ kind: 'text', spans: spansOf(block) })
      return
    }
    const start = Math.max(0, Number(block.attrs.start) || 0)
    block.forEach((item, _offset, index) => {
      const spans = spansOf(item.child(0))
      lines.push(
        block.type.name === 'orderedList'
          ? { kind: 'numbered', number: Math.min(start + index, lastNumber), spans }
          : { kind: 'bullet', spans },
      )
    })
  })
  return lines
}

const paragraphOf = (spans: NoteSpan[]): JSONContent => ({
  type: 'paragraph',
  content: spans.map(({ text, bold, highlight, link }) => ({
    type: 'text',
    text,
    marks: [
      ...(link ? [{ type: 'link', attrs: { href: link } }] : []),
      ...(bold ? [{ type: 'bold' }] : []),
      ...(highlight ? [{ type: 'highlight' }] : []),
    ],
  })),
})

/** The document of the editor with `lines`: neighbours of one list are its items. */
export function documentOf(lines: readonly NoteLine[]): JSONContent {
  const blocks: JSONContent[] = []
  /** The list that the next line continues with this number; any for a bullet. */
  let list: { items: JSONContent[]; next: number | null } | null = null
  for (const line of lines) {
    const paragraph = paragraphOf(line.spans)
    if (line.kind === 'text') {
      blocks.push(paragraph)
      list = null
      continue
    }
    const number = line.kind === 'numbered' ? line.number : null
    if (!list || list.next !== number) {
      list = { items: [], next: number }
      blocks.push(
        number === null
          ? { type: 'bulletList', content: list.items }
          : { type: 'orderedList', attrs: { start: number }, content: list.items },
      )
    }
    list.items.push({ type: 'listItem', content: [paragraph] })
    if (list.next !== null) list.next += 1
  }
  return { type: 'doc', content: blocks }
}
