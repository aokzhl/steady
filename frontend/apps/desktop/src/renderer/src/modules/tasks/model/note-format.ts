import {
  Extension,
  getSchema,
  Mark,
  markInputRule,
  mergeAttributes,
  type Editor,
} from '@tiptap/core'
import { Bold, starInputRegex } from '@tiptap/extension-bold'
import { Document } from '@tiptap/extension-document'
import { HardBreak } from '@tiptap/extension-hard-break'
import { Highlight } from '@tiptap/extension-highlight'
import { BulletList, ListItem, ListKeymap, OrderedList } from '@tiptap/extension-list'
import { Paragraph } from '@tiptap/extension-paragraph'
import { Text } from '@tiptap/extension-text'
import { Placeholder, UndoRedo } from '@tiptap/extensions'
import { Slice, type Node } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import { canSplit } from '@tiptap/pm/transform'
import { noteLink, type NoteLine } from '@steady/task-sync/task-note'
import { documentOf, linesOf } from './note-document'
import { tidyPasted } from './note-paste'

// What the editor of the note can hold: exactly the format of the package (docs/task-sync.md,
// «Заметка»). Anything else that is pasted stays as text.

/** A web or mail address; the package decides which ones a note keeps. */
const Link = Mark.create({
  name: 'link',
  // The text typed after a link is not a part of it.
  inclusive: false,
  addAttributes: () => ({
    href: {
      default: null,
      parseHTML: (element: HTMLElement) => noteLink(element.getAttribute('href') ?? ''),
    },
  }),
  parseHTML: () => [
    {
      tag: 'a[href]',
      // The text of a link the note does not keep stays.
      getAttrs: (element) => noteLink(element.getAttribute('href') ?? '') !== null && null,
    },
  ],
  renderHTML: ({ HTMLAttributes }) => [
    'a',
    mergeAttributes(HTMLAttributes, { rel: 'noreferrer' }),
    0,
  ],
})

/** The line breaks of pasted text and of Shift+Enter: a line of a note is a paragraph or an item. */
const LineBreak = HardBreak.extend({
  addProseMirrorPlugins: () => [
    new Plugin({
      appendTransaction(transactions, _before, { doc, tr }) {
        if (!transactions.some(({ docChanged }) => docChanged)) return null
        const breaks: number[] = []
        doc.descendants((node, position) => {
          if (node.type.name === 'hardBreak') breaks.push(position)
        })
        // From the end, so the earlier positions stay.
        for (const position of breaks.reverse()) {
          // The paragraph alone, or with the item it is in.
          const depth = Math.min(doc.resolve(position).depth, 2)
          tr.delete(position, position + 1)
          if (canSplit(tr.doc, position, depth)) tr.split(position, depth)
        }
        return breaks.length > 0 ? tr : null
      },
    }),
  ],
})

/** The text of copied lines: several as they look, with the signs of their lists, one alone. */
const plainLines = (document: Node) =>
  linesOf(document)
    .map((line, _index, { length }) => {
      const text = line.spans.map((span) => span.text).join('')
      if (line.kind === 'text' || length === 1) return text
      return (line.kind === 'bullet' ? '- ' : `${line.number}. `) + text
    })
    .join('\n')

/** The lines of pasted plain text: lists as the editor makes them of typed ones, the rest as is. */
function plainLine(line: string): NoteLine {
  const [marker, number] = /^(?:[-*•] |(\d{1,9})\. )/.exec(line) ?? []
  const text = line.slice(marker?.length ?? 0)
  const spans = text ? [{ text }] : []
  if (number) return { kind: 'numbered', number: Number(number), spans }
  return { kind: marker ? 'bullet' : 'text', spans }
}

/** How the note goes through the clipboard: by its lines, whatever it is copied from. */
const Clipboard = Extension.create({
  name: 'noteClipboard',
  addProseMirrorPlugins() {
    const { editor } = this
    return [
      new Plugin({
        props: {
          transformPastedHTML: tidyPasted,
          clipboardTextSerializer: (slice) => {
            const whole = editor.schema.topNodeType.createAndFill(null, slice.content)
            return whole ? plainLines(whole) : slice.content.textBetween(0, slice.size, '\n')
          },
          clipboardTextParser(text) {
            const lines = text
              .replaceAll('\0', '')
              .split(/\r\n?|\n/)
              .map(plainLine)
            const { content } = editor.schema.nodeFromJSON(documentOf(lines))
            // Text joins the paragraph at the caret, a list stays one.
            const open = (line: NoteLine | undefined) => (line?.kind === 'text' ? 1 : 0)
            return new Slice(content, open(lines[0]), open(lines.at(-1)))
          },
          // An address pasted alone is a link: of the selected text, or with itself as the text.
          handlePaste(_view, event) {
            const text = event.clipboardData?.getData('text/plain').trim() ?? ''
            // At the caret inside a link it is a part of the text.
            if (editor.state.selection.empty && editor.isActive('link')) return false
            const href = /^(?:https?:\/\/|mailto:)\S+$/i.test(text) ? noteLink(text) : null
            return href !== null && setLink(editor, href, text)
          },
        },
      }),
    ]
  },
})

export const noteExtensions = [
  Document,
  Text,
  Paragraph,
  // First, so a link stays whole around the formats of its text.
  Link,
  Bold.extend({
    // `__init__` of a program is not bold.
    addInputRules() {
      return [markInputRule({ find: starInputRegex, type: this.type })]
    },
    addPasteRules: () => [],
  }),
  // The marker is of the text it was put on, not of the next line.
  Highlight.extend({ keepOnSplit: false, addPasteRules: () => [] }),
  BulletList,
  OrderedList.extend({ addProseMirrorPlugins: () => [] }),
  // An item is one line: the format has no nested lists.
  ListItem.extend({ content: 'paragraph' }),
  ListKeymap,
  LineBreak,
  UndoRedo,
  Clipboard,
  Placeholder.configure({ placeholder: 'Добавить заметку' }),
]

export const noteSchema = getSchema(noteExtensions)

/** Links the selected text, the link the caret is in, or `text` put at the caret. */
export function setLink(editor: Editor, href: string, text: string): boolean {
  const chain = editor.chain().focus()
  if (editor.isActive('link')) chain.extendMarkRange('link')
  else if (editor.state.selection.empty)
    return chain
      .insertContent({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] })
      .run()
  return chain.setMark('link', { href }).run()
}

/** Leaves the text of the link the caret or the selection is in. */
export const removeLink = (editor: Editor) =>
  editor.chain().focus().extendMarkRange('link').unsetMark('link').run()
