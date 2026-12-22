import { useEffect, useRef, useState } from 'react'
import { AppState, Keyboard, Platform } from 'react-native'
import type { EnrichedTextInputInstance } from 'react-native-enriched-html'
import { noteMarkers, useColors } from '@/shared/ui/theme'
import { lineEnd, noteHtml, noteOf } from './note-html'
import type { EditedNote } from './task-note'

/** A longer note is read from the editor in the pauses: for each letter it would take too long. */
const longNote = 10_000
const readAfter = 400
/** The editor always answers; closing the sheet must not depend on it. */
const answerWithin = 1500

/** How long the keyboard is away while the user changes it for another one. */
const keyboardReturns = 3000

const noFormat = { bold: false, highlight: false, link: false, bullets: false, numbers: false }

/** A link being set: the text of the editor from `start` to `end`, and its address so far. */
export type LinkInput = { start: number; end: number; text: string; url: string }

/**
 * Editing `edited` in `NoteField` with the formats of `NoteBar`. It begins with a tap on the note
 * and ends with «Готово», with the keyboard or with another field; `leave` ends it from outside
 * and waits until the last change is saved.
 */
export function useNoteEditor(edited: EditedNote) {
  const colors = useColors()
  const marker = colors['note-highlight']
  const editor = useRef<EnrichedTextInputInstance>(null)
  const latest = useRef(edited)
  useEffect(() => {
    latest.current = edited
  })
  /** The note the editor was opened with and the last one it gave. */
  const source = useRef('')
  const given = useRef('')
  const selection = useRef({ start: 0, end: 0, text: '' })
  const linkAtCaret = useRef<LinkInput | null>(null)
  const reading = useRef<ReturnType<typeof setTimeout>>(undefined)
  const leaving = useRef<Promise<void> | null>(null)
  /** Where the caret goes first; null leaves it at the end. */
  const caret = useRef<number | null>(null)
  /** The address field gives the focus back, during which the editor may lose it once more. */
  const returning = useRef(false)
  const [opened, setOpened] = useState<{ html: string } | null>(null)
  const [keyboardHidden, setKeyboardHidden] = useState(false)
  const [format, setFormat] = useState(noFormat)
  const [link, setLink] = useState<LinkInput | null>(null)
  const linking = link !== null
  const editing = opened !== null

  function take(html: string) {
    const note = noteOf(html, source.current, noteMarkers)
    if (note === given.current) return
    given.current = note
    latest.current.change(note)
  }

  /** Reads the editor now. */
  async function read() {
    clearTimeout(reading.current)
    const answer = editor.current?.getHTML()
    if (!answer) return
    let late: ReturnType<typeof setTimeout> | undefined
    const html = await Promise.race([
      answer.catch(() => null),
      new Promise<null>((done) => {
        late = setTimeout(() => done(null), answerWithin)
      }),
    ])
    clearTimeout(late)
    if (html !== null) take(html)
  }

  /** Something changed in a long note, which does not give its text by itself. */
  function changed() {
    if (given.current.length <= longNote) return
    clearTimeout(reading.current)
    reading.current = setTimeout(() => void read(), readAfter)
  }

  function leave() {
    if (!editing) return Promise.resolve()
    leaving.current ??= (async () => {
      await read()
      editor.current?.blur()
      setOpened(null)
      setLink(null)
      leaving.current = null
      void latest.current.save()
    })()
    return leaving.current
  }

  // The effects below follow the editor for as long as it is open.
  const actions = useRef({ leave, read, linking })
  useEffect(() => {
    actions.current = { leave, read, linking }
  })
  useEffect(() => {
    if (!editing) return
    const android = Platform.OS === 'android'
    const first = caret.current
    if (first !== null) editor.current?.setSelection(first, first)
    // On Android the editor takes the focus itself, see `autoFocus`; iOS would first scroll to the
    // end of the note.
    if (!android) editor.current?.focus()
    // Android may leave a field that has just appeared without the keyboard.
    const asking = setTimeout(() => {
      if (android && !Keyboard.isVisible()) editor.current?.focus()
    }, 300)
    /** What is typed so far, while the note stays open. */
    const save = () => void actions.current.read().then(() => latest.current.save())
    let away: ReturnType<typeof setTimeout> | undefined
    let revealed = !android
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardHidden(true)
      save()
      clearTimeout(away)
      away = setTimeout(() => {
        // The address field keeps the note open.
        if (!actions.current.linking) void actions.current.leave()
      }, keyboardReturns)
    })
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      clearTimeout(away)
      setKeyboardHidden(false)
      if (revealed) return
      revealed = true
      // Android scrolls to the caret only when it moves.
      const end = first ?? selection.current.end
      if (end === 0) return
      editor.current?.setSelection(end - 1, end - 1)
      editor.current?.setSelection(end, end)
    })
    const app = AppState.addEventListener('change', (state) => {
      if (state !== 'active') save()
    })
    return () => {
      hidden.remove()
      shown.remove()
      app.remove()
      clearTimeout(asking)
      clearTimeout(away)
      clearTimeout(reading.current)
    }
  }, [editing])
  const { onReplaced } = edited
  useEffect(() => {
    if (!editing) return
    return onReplaced?.((note) => {
      source.current = note
      given.current = note
      editor.current?.setValue(noteHtml(note, marker))
    })
  }, [editing, onReplaced, marker])

  return {
    editor,
    opened,
    editing,
    /** Whether `NoteBar` is shown: while the note is edited and the keyboard is not hidden. */
    bar: editing && (linking || !keyboardHidden),
    format,
    link,
    marker,
    /** Opens the editor with the caret after the line `index`, or after the last one. */
    begin(index?: number) {
      const { note } = latest.current
      source.current = note
      given.current = note
      linkAtCaret.current = null
      setFormat(noFormat)
      setKeyboardHidden(false)
      caret.current = index === undefined ? null : lineEnd(note, index)
      setOpened({ html: noteHtml(note, marker) })
    },
    leave,
    take,
    changed,
    /** Whether the editor gives its text with every change. */
    follows: edited.note.length <= longNote,
    setFormat,
    select: ({ start, end, text }: { start: number; end: number; text: string }) => {
      selection.current = { start, end, text }
    },
    /** The link at the caret; an empty address tells that the caret left it. */
    detectLink: ({ start, end, text, url }: LinkInput) => {
      linkAtCaret.current = url ? { start, end, text, url } : null
    },
    startLink: () =>
      setLink((format.link ? linkAtCaret.current : null) ?? { ...selection.current, url: '' }),
    endLink() {
      returning.current = true
      setLink(null)
      editor.current?.focus()
      setTimeout(() => {
        returning.current = false
        // On Android the address field takes the keyboard away with it.
        if (Platform.OS === 'android') editor.current?.focus()
      }, 300)
    },
    /** The editor lost the focus. */
    blurred() {
      if (!linking && !returning.current) void leave()
    },
  }
}

export type NoteEditor = ReturnType<typeof useNoteEditor>
