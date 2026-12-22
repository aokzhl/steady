import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Keyboard, Platform } from 'react-native'
import type { EnrichedTextInputInstance } from 'react-native-enriched-html'
import { noteMarkers, useColors } from '@/shared/ui/theme'
import { followedText, lineEnd, noteHtml, noteOf, openedNote, type OpenedNote } from './note-html'
import type { EditedNote } from './task-note'

/**
 * A longer note tells only its plain text with every letter: its HTML would take the editor too
 * long, so it is read in the pauses and gives the formats.
 */
const longNote = 10_000
const readAfter = 400
/** The formats wait no longer than this, also for a user who types on. */
const readWithin = 2000
/** Closing the note waits no longer for the editor. */
const answerWithin = 1500

/** How long the keyboard is away while the user changes it for another one. */
const keyboardReturns = 3000

const noFormat = { bold: false, highlight: false, link: false, bullets: false, numbers: false }

/** A link being set: the text of the editor from `start` to `end`, and its address so far. */
export type LinkInput = { start: number; end: number; text: string; url: string }

/** `answer`, or null if it fails or comes too late. */
async function inTime<Answer>(answer: Promise<Answer>) {
  let late: ReturnType<typeof setTimeout> | undefined
  const result = await Promise.race([
    answer.catch(() => null),
    new Promise<null>((done) => {
      late = setTimeout(() => done(null), answerWithin)
    }),
  ])
  clearTimeout(late)
  return result
}

type ReaderListener = {
  /** A change of the user, at once; the formats of a long note may follow later. */
  onNote: (note: string) => void
  /** The formats have been read. */
  onRead: () => void
}

/** What the open editor gives as the text of the note, from `attach` to `close`. */
function createReader() {
  let instance: EnrichedTextInputInstance | null = null
  let listener: ReaderListener | null = null
  let opened: OpenedNote = openedNote('', noteMarkers)
  let given = ''
  /** Whether the first text of the editor is known: what comes before it is no change. */
  let known = false
  let early: string | null = null
  /** Follows the plain text of a long note; null for a note that gives its HTML by itself. */
  let follow: ((text: string) => string) | null = null
  let text: string | null = null
  /** Counts the changes the HTML may not have yet. */
  let changes = 0
  let pendingSince: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Another note in the editor leaves the answers about the previous one without use. */
  let session = 0

  function give(note: string) {
    if (note === given) return
    given = note
    listener?.onNote(note)
  }
  function takeHtml(html: string) {
    const note = noteOf(html, opened, noteMarkers)
    follow = note.length > longNote ? followedText(note, opened) : null
    return note
  }
  function settleFirst(html: string | null) {
    if (known) return
    known = true
    if (html !== null) opened = openedNote(opened.source, noteMarkers, html)
    else if (early !== null) give(takeHtml(early))
  }
  /** Reads the formats after a pause, or once they have waited long enough. */
  function request() {
    changes += 1
    pendingSince ??= Date.now()
    schedule(Math.min(readAfter, Math.max(0, pendingSince + readWithin - Date.now())))
  }
  function schedule(after: number) {
    clearTimeout(timer)
    timer = setTimeout(() => void read(), after)
  }

  /** Reads the editor now; false if it did not answer in time. Its answer counts also later. */
  async function read() {
    clearTimeout(timer)
    if (!instance) return pendingSince === null
    const [asked, at] = [session, changes]
    const taken = instance.getHTML().then(
      (html) => {
        if (asked !== session) return true
        settleFirst(null)
        listener?.onRead()
        const note = takeHtml(html)
        if (at === changes) {
          pendingSince = null
          give(note)
          return true
        }
        // The user typed on: the newer text with the formats read now.
        give(follow && text !== null ? follow(text) : note)
        return true
      },
      () => false,
    )
    const answered = await inTime(taken)
    // The next reading tries again.
    if (!answered && asked === session && pendingSince !== null) schedule(readWithin)
    return answered === true
  }

  function open(source: string) {
    session += 1
    clearTimeout(timer)
    opened = openedNote(source, noteMarkers)
    given = source
    known = false
    early = null
    text = null
    pendingSince = null
    follow = source.length > longNote ? followedText(source, opened) : null
  }
  /** Learns what the editor made of the note: it answers before anything the user does later. */
  function learnFirst() {
    const asked = session
    if (!instance) return
    void inTime(instance.getHTML()).then((html) => {
      if (asked === session) settleFirst(html)
    })
  }

  return {
    open,
    attach(editor: EnrichedTextInputInstance | null, listening: ReaderListener) {
      instance = editor
      listener = listening
      learnFirst()
    },
    /** Puts another note in the place of the opened one. */
    replace(source: string, html: string) {
      open(source)
      instance?.setValue(html)
      learnFirst()
    },
    onHtml(html: string) {
      // The editor may still tell something while it goes away.
      if (!instance) return
      if (known) give(takeHtml(html))
      else early = html
    },
    onText(next: string) {
      if (!instance || !follow || next === text) return
      text = next
      const note = follow(next)
      if (note === given) return
      give(note)
      request()
    },
    /** A format changed, which a long note does not tell. */
    onFormat() {
      if (instance && follow) request()
    },
    read,
    /** Whether the user changed something that only the HTML tells. */
    isPending: () => pendingSince !== null,
    close() {
      session += 1
      clearTimeout(timer)
      pendingSince = null
      instance = null
    },
  }
}

/**
 * Editing `edited` in `NoteField` with the formats of `NoteBar`. It begins with a tap on the note
 * and ends with «Готово», with the keyboard or with another field; `leave` ends it from outside
 * and waits until the last change is taken.
 */
export function useNoteEditor(edited: EditedNote) {
  const colors = useColors()
  const marker = colors['note-highlight']
  const editor = useRef<EnrichedTextInputInstance>(null)
  const latest = useRef(edited)
  useEffect(() => {
    latest.current = edited
  })
  /** The editor did not give the formats when the note was to be closed. */
  const [unread, setUnread] = useState(false)
  const [reader] = useState(createReader)
  const selection = useRef({ start: 0, end: 0, text: '' })
  const linkAtCaret = useRef<LinkInput | null>(null)
  const leaving = useRef<Promise<boolean> | null>(null)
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

  /** Reads the editor; false if the formats of the last change are still not known. */
  async function read() {
    return (await reader.read()) || !reader.isPending()
  }

  /** Ends the editing without what the editor may still have. */
  function abandon() {
    reader.close()
    editor.current?.blur()
    setOpened(null)
    setLink(null)
    setUnread(false)
  }

  /** Ends the editing; false if the editor does not give its text, which keeps it open. */
  function leave() {
    if (!editing) return Promise.resolve(true)
    leaving.current ??= (async () => {
      const done = await read()
      if (done) {
        abandon()
        void latest.current.save()
      } else setUnread(true)
      leaving.current = null
      return done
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
    reader.attach(editor.current, {
      onNote: (note) => latest.current.change(note),
      onRead: () => setUnread(false),
    })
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
    const save = () => {
      void latest.current.save()
      void actions.current.read().then(() => latest.current.save())
    }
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
      reader.close()
    }
  }, [editing, reader])
  const { onReplaced } = edited
  useEffect(() => {
    if (!editing) return
    return onReplaced?.((note) => reader.replace(note, noteHtml(note, marker)))
  }, [editing, onReplaced, marker, reader])

  /** Opens the editor with the caret after the line `index`, or after the last one. */
  const begin = useCallback(
    (index?: number) => {
      const { note } = latest.current
      reader.open(note)
      linkAtCaret.current = null
      setFormat(noFormat)
      setKeyboardHidden(false)
      caret.current = index === undefined ? null : lineEnd(note, index)
      setOpened({ html: noteHtml(note, marker) })
    },
    [marker, reader],
  )

  return {
    editor,
    opened,
    editing,
    /** Whether `NoteBar` is shown: while the note is edited and the keyboard is not hidden. */
    bar: editing && (linking || !keyboardHidden),
    format,
    link,
    marker,
    begin,
    leave,
    abandon,
    /** The note could not be closed: the editor does not give its text. */
    unread,
    retry: () => void read(),
    onHtml: reader.onHtml,
    onText: reader.onText,
    onFormat: reader.onFormat,
    /** Whether the editor gives its HTML with every change. */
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
