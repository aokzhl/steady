import { useEffect, useMemo, useRef, useState } from 'react'
import type { EditorOptions } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/react'
import { normalNote, parseNote, writeNote } from '@steady/task-sync/task-note'
import { openLink } from '@/shared/api'
import { documentOf, linesOf } from '../model/note-document'
import { noteExtensions } from '../model/note-format'
import { NoteMenu } from './note-menu'

type NoteEditorProps = {
  /** The note; one that is not what the editor gave last replaces its text. */
  note: string
  onChange: (note: string) => void
  /** The focus left the note. */
  onLeave?: (() => void) | undefined
  readOnly: boolean
  /** The ids of the heading and of what is wrong with the note. */
  labelledBy: string
  describedBy: string | undefined
}

/**
 * The formatted text of a note. It holds only the format of the package and gives the note as the
 * package writes it, with the lines the user did not change as they were.
 */
export const NoteEditor = ({
  note,
  onChange,
  onLeave,
  readOnly,
  labelledBy,
  describedBy,
}: NoteEditorProps) => {
  const [linking, setLinking] = useState(false)
  const isLinking = useRef(linking)
  useEffect(() => {
    isLinking.current = linking
  }, [linking])
  /** The note the text was opened with, whose lines keep their source. */
  const opened = useRef(note)
  /** The note as the editor gave it last. */
  const given = useRef(note)
  const [content] = useState(() => documentOf(parseNote(note)))
  const editorProps = useMemo<EditorOptions['editorProps']>(
    () => ({
      attributes: {
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-labelledby': labelledBy,
        ...(readOnly ? { 'aria-readonly': 'true' } : {}),
        ...(describedBy ? { 'aria-describedby': describedBy, 'aria-invalid': 'true' } : {}),
      },
      handleDOMEvents: {
        // The editor takes every Escape for its own; one with nothing to put away leaves the task.
        keydown: (view, event) =>
          event.key === 'Escape' &&
          !event.isComposing &&
          !isLinking.current &&
          view.state.selection.empty,
      },
      handleKeyDown(_view, event) {
        // ⌘⇧K, also from a layout without Latin letters.
        if (!event.metaKey || !event.shiftKey || event.code !== 'KeyK') return false
        setLinking(true)
        return true
      },
    }),
    [readOnly, labelledBy, describedBy],
  )
  const editor = useEditor({
    extensions: noteExtensions,
    content,
    editable: !readOnly,
    enablePasteRules: false,
    onUpdate({ editor }) {
      given.current = writeNote(linesOf(editor.state.doc), opened.current)
      onChange(given.current)
    },
    onBlur: () => onLeave?.(),
    editorProps,
  })
  useEffect(() => {
    if (normalNote(note) === normalNote(given.current)) return
    opened.current = note
    given.current = note
    editor
      .chain()
      // An undo does not bring back the note of another device.
      .setMeta('addToHistory', false)
      .setContent(documentOf(parseNote(note)), { emitUpdate: false })
      .run()
  }, [note, editor])
  // `useEditor` takes `editable` only at first.
  useEffect(() => {
    editor.setEditable(!readOnly, false)
  }, [readOnly, editor])
  return (
    <div
      className="note-editor"
      data-readonly={readOnly || undefined}
      onKeyDown={(event) => {
        // Escape puts the menu of the selected text away first, also with the tooltip of its button,
        // which has taken the key already; the next one leaves the task.
        const { empty, to } = editor.state.selection
        if (event.key !== 'Escape' || empty || readOnly) return
        if (event.nativeEvent.isComposing) return
        event.preventDefault()
        editor.commands.setTextSelection(to)
      }}
      onClick={(event) => {
        const link = event.target instanceof Element && event.target.closest('a')
        if (!link) return
        event.preventDefault()
        // A click alone puts the caret into the text of the link.
        if (event.metaKey || readOnly) void openLink(link.getAttribute('href') ?? '')
      }}
    >
      <EditorContent editor={editor} />
      {!readOnly && <NoteMenu editor={editor} linking={linking} setLinking={setLinking} />}
    </div>
  )
}
