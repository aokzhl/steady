import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppState, Keyboard, Platform } from 'react-native'
import type { EnrichedTextInputInstance } from 'react-native-enriched-html'
import { noteMarkers, useColors } from '@/shared/ui/theme'
import {
  followedText,
  lineEnd,
  noteHtml,
  openedNote,
  otherHighlights,
  readHtml,
  textLength,
  withMarker,
  type OpenedNote,
} from './note-html'
import type { EditedNote } from './task-note'

/**
 * A longer note tells only its plain text with every letter: its HTML would take the editor too
 * long, so it is read in the pauses and gives the formats.
 */
const longNote = 10_000
const readAfter = 400
/** The formats wait no longer than this after the last reading, also for a user who types on. */
const readWithin = 2000
/** Closing the note waits no longer for the editor. */
const answerWithin = 3000
/** The search for the highlights asks the editor again after this, then more seldom. */
const askAgainAfter = 300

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
  /** Counts the changes the HTML may not have yet. */
  let changes = 0
  let pendingSince: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Another note in the editor leaves the answers about the previous one without use. */
  let session = 0
  /** The last question the editor has not answered yet: while the user types it takes one at a time. */
  let asking: Promise<boolean> | null = null
  /** Counts what the editor has told, to know an answer that something was typed after. */
  let told = 0
  /** Only the last search for the highlights counts. */
  let searches = 0

  function give(note: string) {
    if (note === given) return
    given = note
    listener?.onNote(note)
  }
  function takeHtml(html: string) {
    const { note, follow: following } = readHtml(html, opened, noteMarkers)
    follow = note.length > longNote ? following() : null
    return note
  }
  function settleFirst(html: string | null) {
    if (known) return
    known = true
    if (html !== null) {
      opened = openedNote(opened.source, noteMarkers, html)
      takeHtml(html)
    } else if (early !== null) give(takeHtml(early))
  }
  /** Reads the formats after a pause, or once they have waited long enough. */
  function request() {
    changes += 1
    pendingSince ??= Date.now()
    schedule(Math.min(readAfter, Math.max(0, pendingSince + readWithin - Date.now())))
  }
  function schedule(after: number) {
    clearTimeout(timer)
    // An answer on its way asks again by itself if anything is left.
    timer = setTimeout(() => {
      if (!asking) void ask()
    }, after)
  }

  /** Asks the editor and gives its answer to `take`; false if it fails. */
  function put(take: (html: string) => void) {
    if (!instance) return Promise.resolve(false)
    const asked = session
    const answer: Promise<boolean> = instance
      .getHTML()
      .then(
        (html) => {
          if (asked === session) take(html)
          return true
        },
        () => false,
      )
      .then((done) => {
        if (asking === answer) asking = null
        if (asked === session && pendingSince !== null) {
          pendingSince = Date.now()
          schedule(done ? readAfter : readWithin)
        }
        return done
      })
    asking = answer
    return answer
  }
  function ask() {
    const at = changes
    return put((html) => {
      settleFirst(null)
      listener?.onRead()
      if (at === changes) pendingSince = null
      // The events of the editor come in order, so its HTML has every text told so far.
      give(takeHtml(html))
    })
  }

  /**
   * Reads the editor now, also while an earlier answer is on its way: that may miss the last change.
   * False if it did not answer in time; its answer counts also later.
   */
  async function read() {
    clearTimeout(timer)
    if (!instance) return pendingSince === null
    const asked = session
    const done = await inTime(ask())
    // An editor that does not answer at all is asked anew.
    if (done === null && asked === session) asking = null
    return done === true
  }

  function open(source: string) {
    session += 1
    clearTimeout(timer)
    opened = openedNote(source, noteMarkers)
    given = source
    known = false
    early = null
    pendingSince = null
    asking = null
    follow = source.length > longNote ? followedText(source, opened) : null
  }
  /** Learns what the editor made of the note: it answers before anything the user does later. */
  function learnFirst() {
    const asked = session
    void inTime(put(settleFirst)).then((done) => {
      if (asked === session && !done) settleFirst(null)
    })
  }

  /** Gives `take` the highlights in a colour other than `marker` gives by then. */
  function findOtherHighlights(
    marker: () => string,
    take: (ranges: { start: number; end: number }[], html: string) => void,
  ) {
    const asked = session
    const search = (searches += 1)
    const isCurrent = () => asked === session && search === searches
    let next: ReturnType<typeof setTimeout> | undefined
    function look(patience: number) {
      const at = told
      // While Android draws another theme, the answer of the editor may be lost.
      next = setTimeout(() => {
        if (isCurrent()) look(Math.min(2 * patience, readWithin))
      }, patience)
      void put((html) => {
        // What is typed meanwhile moves them.
        if (!isCurrent() || at !== told) return
        clearTimeout(next)
        searches += 1
        take(otherHighlights(html, noteMarkers, marker()), html)
      })
    }
    look(askAgainAfter)
  }

  return {
    open,
    findOtherHighlights,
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
      told += 1
      if (known) give(takeHtml(html))
      else early = html
    },
    onText(next: string) {
      told += 1
      if (!instance || !follow) return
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
  /** The colour the highlight in the editor has or is getting. */
  const shownMarker = useRef(marker)
  /** The selection before the theme changed, until the editor has its colours. */
  const caretBefore = useRef<{ start: number; end: number } | null>(null)
  /** The address field gives the focus back, during which the editor may lose it once more. */
  const returning = useRef(false)
  /** Removes the address field if it does not tell in time that the note has taken its focus. */
  const linkCloses = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** Ends the editing unless the keyboard returns. */
  const away = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [opened, setOpened] = useState<{ html: string } | null>(null)
  /** The sheet draws the editor a moment after the note was opened. */
  const [drawn, setDrawn] = useState(false)
  const [keyboardHidden, setKeyboardHidden] = useState(false)
  const [format, setFormat] = useState(noFormat)
  const [link, setLink] = useState<LinkInput | null>(null)
  const linking = link !== null
  const editing = opened !== null

  /** Reads the editor; false if the formats of the last change are still not known. */
  const read = useCallback(async () => (await reader.read()) || !reader.isPending(), [reader])

  /** Ends the editing without what the editor may still have. */
  const abandon = useCallback(() => {
    reader.close()
    editor.current?.blur()
    setOpened(null)
    setLink(null)
    setUnread(false)
  }, [reader])

  /** Ends the editing; false if the editor does not give its text, which keeps it open. */
  const leave = useCallback(() => {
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
  }, [abandon, editing, read])

  // The effects below follow the editor for as long as it is open.
  const actions = useRef({ leave, read, linking })
  useEffect(() => {
    actions.current = { leave, read, linking }
  })
  useEffect(() => {
    if (!editing || !drawn) return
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
    let revealed = !android
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardHidden(true)
      save()
      clearTimeout(away.current)
      away.current = setTimeout(() => {
        // The address field keeps the note open.
        if (!actions.current.linking) void actions.current.leave()
      }, keyboardReturns)
    })
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      clearTimeout(away.current)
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
      clearTimeout(away.current)
      clearTimeout(linkCloses.current)
      reader.close()
    }
  }, [editing, drawn, reader])
  useLayoutEffect(() => {
    // Only here has the editor not taken the new colours yet.
    if (shownMarker.current !== marker) caretBefore.current ??= selection.current
  }, [marker])
  useEffect(() => {
    if (!editing || !drawn || shownMarker.current === marker) return
    shownMarker.current = marker
    reader.findOtherHighlights(
      () => shownMarker.current,
      (ranges, html) => {
        const color = shownMarker.current
        if (Platform.OS === 'ios') {
          // The editor of iOS takes a third of a second for each highlight, so it gets all of them at
          // once. In other colours it drops the empty lines at the end, and forgets the format at the
          // caret until that is put anew.
          const before = caretBefore.current ?? selection.current
          const dropped = Math.max(0, before.end - textLength(html))
          if (ranges.length > 0 || dropped > 0)
            editor.current?.setValue(
              withMarker(html, noteMarkers, color).replace(
                '</html>',
                '<br>'.repeat(dropped) + '$&',
              ),
            )
          const { start, end } = dropped > 0 ? before : selection.current
          editor.current?.setSelection(start, end)
          caretBefore.current = null
          return
        }
        // The one of Android would drop them with a new value, and is quick to format.
        const { start, end } = selection.current
        for (const range of ranges) {
          editor.current?.setSelection(range.start, range.end)
          editor.current?.setStyle({ backgroundColor: color })
        }
        if (ranges.length > 0) editor.current?.setSelection(start, end)
      },
    )
  }, [editing, drawn, marker, reader])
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
      // The editor may tell nothing of a caret that stays where it is.
      const at = lineEnd(note, index ?? Infinity)
      selection.current = { start: at, end: at, text: '' }
      shownMarker.current = marker
      caretBefore.current = null
      setOpened({ html: noteHtml(note, marker) })
    },
    [marker, reader],
  )

  const closeLink = useCallback(() => {
    clearTimeout(linkCloses.current)
    setLink(null)
    setTimeout(() => (returning.current = false), 300)
  }, [])
  /** The editor is on screen, until the returned function is called. */
  const draw = useCallback(() => {
    setDrawn(true)
    return () => setDrawn(false)
  }, [])
  /** Whether the editor gives its HTML with every change. */
  const follows = edited.note.length <= longNote

  // The same object until something of it changes: whoever has it is not drawn with its sheet.
  return useMemo(
    () => ({
      editor,
      draw,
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
      follows,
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
      /**
       * The note takes the focus back from the address field, which stays until `linkLeft`: a field
       * that goes away with the focus hides the keyboard, and on Android it may not come back.
       */
      endLink() {
        returning.current = true
        clearTimeout(away.current)
        setKeyboardHidden(false)
        editor.current?.focus()
        clearTimeout(linkCloses.current)
        linkCloses.current = setTimeout(closeLink, 1000)
      },
      /** The address field has lost the focus to the note. */
      linkLeft: closeLink,
      /** The editor lost the focus. */
      blurred() {
        if (!linking && !returning.current) void leave()
      },
    }),
    [
      abandon,
      begin,
      closeLink,
      draw,
      editing,
      follows,
      format,
      keyboardHidden,
      leave,
      link,
      linking,
      marker,
      opened,
      read,
      reader,
      unread,
    ],
  )
}

export type NoteEditor = ReturnType<typeof useNoteEditor>
