import type { NoteLine, NoteSpan } from '@steady/task-sync'
import { noteLink, parseNote } from '@steady/task-sync/task-note'
import Bold from 'lucide-react-native/icons/bold'
import Check from 'lucide-react-native/icons/check'
import Highlighter from 'lucide-react-native/icons/highlighter'
import Link from 'lucide-react-native/icons/link'
import List from 'lucide-react-native/icons/list'
import ListOrdered from 'lucide-react-native/icons/list-ordered'
import type { LucideIcon } from 'lucide-react-native'
import { useEffect, useRef, useState } from 'react'
import {
  Alert as SystemDialog,
  AppState,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import { EnrichedTextInput, type EnrichedTextInputInstance } from 'react-native-enriched-html'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { TextField } from '@/shared/ui/text-field'
import {
  controlHeight,
  noteMarkers,
  spacing,
  touchSlop,
  typography,
  useColors,
} from '@/shared/ui/theme'
import { lineEnd, noteHtml, noteOf } from '../model/note-html'
import type { EditedNote } from '../model/task-note'

/** A longer note is read from the editor in the pauses: for each letter it would take too long. */
const longNote = 10_000
const readAfter = 400
/** The editor always answers; closing the sheet must not depend on it. */
const answerWithin = 1500

/** How long the keyboard is away while the user changes it for another one. */
const keyboardReturns = 3000

const noFormat = { bold: false, highlight: false, link: false, bullets: false, numbers: false }

/** A link being set: the text of the editor from `start` to `end`, and its address so far. */
type LinkInput = { start: number; end: number; text: string; url: string }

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

type NoteEditor = ReturnType<typeof useNoteEditor>

/** How far an item of a list begins, and where the middle of its bullet or number is. */
const items = { bullet: { indent: 20, middle: 7 }, numbered: { indent: 24, middle: 10 } }
const bulletSize = 5

/** One line of the note as text. */
function Spans({ spans, marker }: { spans: readonly NoteSpan[]; marker: string }) {
  const colors = useColors()
  return spans.map(({ text, bold, highlight, link }, index) => (
    <Text
      key={index}
      {...(link
        ? {
            accessibilityRole: 'link' as const,
            onPress: () =>
              void Linking.openURL(link).catch(() =>
                SystemDialog.alert('Не удалось открыть ссылку', link),
              ),
          }
        : {})}
      style={{
        fontWeight: bold ? '700' : undefined,
        backgroundColor: highlight ? marker : undefined,
        color: link ? colors.primary : undefined,
        textDecorationLine: link ? 'underline' : 'none',
      }}
    >
      {text}
    </Text>
  ))
}

/**
 * The note while it is not edited: links open in the browser of the phone, and a tap on a line
 * gives it with `onEdit`; without it the note can only be read.
 */
function NoteText({
  note,
  marker,
  onEdit,
}: {
  note: string
  marker: string
  onEdit: ((index: number) => void) | null
}) {
  const colors = useColors()
  const text = {
    color: onEdit ? colors.foreground : colors['muted-foreground'],
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
  }
  const lineHeight = text.lineHeight * useWindowDimensions().fontScale
  const itemMarker = (line: NoteLine) =>
    line.kind === 'text' ? null : line.kind === 'bullet' ? (
      <View
        style={{
          width: items.bullet.indent,
          height: lineHeight,
          paddingLeft: items.bullet.middle - bulletSize / 2,
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: bulletSize,
            height: bulletSize,
            borderRadius: bulletSize / 2,
            backgroundColor: colors['muted-foreground'],
          }}
        />
      </View>
    ) : (
      <Text
        style={[
          text,
          {
            minWidth: items.numbered.indent,
            paddingRight: items.numbered.indent - 2 * items.numbered.middle,
            textAlign: 'center',
            color: colors['muted-foreground'],
          },
        ]}
      >
        {line.number}.
      </Text>
    )
  return parseNote(note).map((line, index) => (
    <View key={index} style={{ flexDirection: 'row' }}>
      {itemMarker(line)}
      <Text
        // An empty line takes its place too.
        style={[text, { flex: 1, minHeight: lineHeight }]}
        accessibilityHint={onEdit ? 'Открывает заметку для правки' : undefined}
        suppressHighlighting
        onPress={onEdit ? () => onEdit(index) : undefined}
      >
        <Spans spans={line.spans} marker={marker} />
      </Text>
    </View>
  ))
}

/** «Сохраняется…», «Сохранено» or «Не сохранено» with a retry unless the note is to be corrected. */
function NoteStatus({
  status,
  onRetry,
}: {
  status: 'saving' | 'saved' | 'failed'
  onRetry: (() => void) | null
}) {
  const colors = useColors()
  const text = {
    color: status === 'failed' ? colors.destructive : colors['muted-foreground'],
    fontSize: typography.caption.size,
    lineHeight: typography.caption.lineHeight,
    fontWeight: '500' as const,
  }
  if (status === 'failed')
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={onRetry ? 'Заметка не сохранена. Повторить' : 'Заметка не сохранена'}
        disabled={onRetry === null}
        testID="retry-note"
        onPress={onRetry ?? undefined}
        hitSlop={spacing['space-3']}
      >
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={text}>
          {onRetry ? 'Не сохранено · Повторить' : 'Не сохранено'}
        </Text>
      </Pressable>
    )
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      {status === 'saved' && <Check size={11} color={colors['muted-foreground']} />}
      <Text testID="note-status" style={text}>
        {status === 'saved' ? 'Сохранено' : 'Сохраняется…'}
      </Text>
    </View>
  )
}

/** The section «Заметка» of the details and the full form; `NoteBar` belongs under it. */
export function NoteField({
  editor: note,
  text,
  status,
  problem = null,
  readOnly = false,
  onRetry = null,
}: {
  editor: NoteEditor
  text: string
  /** Null while there is nothing to tell. */
  status: 'saving' | 'saved' | 'failed' | null
  /** What to correct in the note. */
  problem?: string | null
  readOnly?: boolean
  onRetry?: (() => void) | null
}) {
  const colors = useColors()
  const { opened, marker } = note
  const body = { fontSize: typography.body.size, lineHeight: typography.body.lineHeight }
  return (
    <View
      style={{
        gap: spacing['space-2'],
        paddingTop: spacing['space-4'],
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text
          accessibilityRole="header"
          style={{ color: colors.foreground, fontSize: typography.label.size, fontWeight: '600' }}
        >
          Заметка
        </Text>
        {status && <NoteStatus status={status} onRetry={onRetry} />}
      </View>
      {readOnly && !opened ? (
        <View testID="note">
          <NoteText note={text} marker={marker} onEdit={null} />
        </View>
      ) : (
        <Pressable
          // The lines are what a screen reader reads and opens.
          accessible={false}
          testID="note"
          onPress={opened ? () => note.editor.current?.focus() : () => note.begin()}
          style={{
            minHeight: 88 + 2 * ringWidth,
            margin: -ringWidth,
            borderWidth: ringWidth,
            borderRadius: 10 + ringWidth,
            borderColor: opened ? colors.ring + '80' : 'transparent',
          }}
        >
          <View
            style={{
              flexGrow: 1,
              paddingVertical: opened ? 0 : spacing['space-2'],
              paddingHorizontal: opened ? 0 : spacing['space-3'],
              borderRadius: 10,
              backgroundColor: colors.secondary + 'B8',
            }}
          >
            {opened ? (
              <EnrichedTextInput
                ref={note.editor}
                testID="note-editor"
                accessibilityLabel="Заметка"
                autoFocus={Platform.OS === 'android'}
                // The sheet scrolls and keeps the caret over the keyboard.
                scrollEnabled={false}
                defaultValue={opened.html}
                placeholder={placeholder}
                placeholderTextColor={colors['muted-foreground']}
                selectionColor={colors.ring}
                cursorColor={colors.primary}
                mentionIndicators={noIndicators}
                // Only «Ссылка» makes a link, as on the Mac.
                linkRegex={null}
                // The HTML is our own, and the spaces in it are the user's.
                useHtmlNormalizer={false}
                htmlStyle={{
                  a: { color: colors.primary, textDecorationLine: 'underline' },
                  ul: { ...listStyle.ul, bulletColor: colors['muted-foreground'] },
                  ol: { ...listStyle.ol, markerColor: colors['muted-foreground'] },
                }}
                style={{
                  ...body,
                  flexGrow: 1,
                  minHeight: 88,
                  paddingVertical: spacing['space-2'],
                  paddingHorizontal: spacing['space-3'],
                  color: colors.foreground,
                }}
                onBlur={note.blurred}
                onChangeText={note.changed}
                {...(note.follows
                  ? {
                      onChangeHtml: ({ nativeEvent }: { nativeEvent: { value: string } }) =>
                        note.take(nativeEvent.value),
                    }
                  : {})}
                onChangeSelection={({ nativeEvent }) => note.select(nativeEvent)}
                onLinkDetected={note.detectLink}
                onChangeState={({ nativeEvent: state }) =>
                  note.setFormat({
                    bold: state.bold.isActive,
                    highlight: noteMarkers.includes(state.customStyle.backgroundColor),
                    link: state.link.isActive,
                    bullets: state.unorderedList.isActive,
                    numbers: state.orderedList.isActive,
                  })
                }
              />
            ) : text === '' ? (
              <Text
                accessibilityHint="Открывает заметку для правки"
                onPress={() => note.begin()}
                style={{ ...body, color: colors['muted-foreground'] }}
              >
                {placeholder}
              </Text>
            ) : (
              <NoteText note={text} marker={marker} onEdit={note.begin} />
            )}
          </View>
        </Pressable>
      )}
      {problem !== null && <Alert>{problem}</Alert>}
    </View>
  )
}

const placeholder = 'Добавить заметку'
const noIndicators: string[] = []
/**
 * The lists as `NoteText` draws them. iOS puts the middle of a bullet at the margin, Android its
 * left edge; both put the middle of a number there.
 */
const listStyle = {
  ul: {
    bulletSize,
    marginLeft: items.bullet.middle - (Platform.OS === 'ios' ? 0 : bulletSize / 2),
    gapWidth:
      items.bullet.indent - items.bullet.middle - (Platform.OS === 'ios' ? 0 : bulletSize / 2),
  },
  ol: {
    marginLeft: items.numbered.middle,
    gapWidth: items.numbered.indent - items.numbered.middle,
  },
}
/** The ring around the note while it is edited, as the mockups draw it. */
const ringWidth = 3

function FormatButton({
  label,
  icon: Icon,
  active,
  onPress,
}: {
  label: string
  icon: LucideIcon
  active: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      hitSlop={{ top: touchSlop, bottom: touchSlop, left: 1, right: 1 }}
      style={({ pressed }) => ({
        width: controlHeight,
        height: controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 10,
        backgroundColor: active ? colors.active : pressed ? colors.accent : 'transparent',
      })}
    >
      <Icon size={19} color={active ? colors.primary : colors['muted-foreground']} />
    </Pressable>
  )
}

/** The address of the link at the selection, in place of the formats. */
function LinkBar({ editor: note, link }: { editor: NoteEditor; link: LinkInput }) {
  const [url, setUrl] = useState(link.url)
  const [wrong, setWrong] = useState(false)
  /** The bar gives the keyboard back to the note itself. */
  const done = useRef(false)
  function end(change: (instance: EnrichedTextInputInstance) => void) {
    done.current = true
    const instance = note.editor.current
    note.endLink()
    if (instance) change(instance)
    note.changed()
  }
  function apply() {
    const address = noteLink(url)
    if (address === null) return setWrong(true)
    end((instance) => instance.setLink(link.start, link.end, link.text || url.trim(), address))
  }
  return (
    <View style={{ flex: 1, gap: spacing['space-1'], paddingVertical: spacing['space-1'] }}>
      <TextField
        label="Адрес ссылки"
        labelHidden
        placeholder="https://"
        value={url}
        error={wrong ? 'Введите адрес сайта или почты.' : undefined}
        onChangeText={(text) => {
          setUrl(text)
          setWrong(false)
        }}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={apply}
        onBlur={() => {
          // The user went on to another field.
          if (!done.current) void note.leave()
        }}
        testID="note-link"
        style={{ minHeight: controlHeight, borderRadius: 10 }}
      />
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        {link.url !== '' && (
          <Action
            label="Убрать ссылку"
            variant="text"
            onPress={() => end((instance) => instance.removeLink(link.start, link.end))}
          />
        )}
        <Action label="Отмена" variant="text" onPress={() => end(() => {})} />
        <Action
          label="Добавить"
          variant="text"
          testID="apply-link"
          disabled={url.trim() === ''}
          onPress={apply}
        />
      </View>
    </View>
  )
}

/**
 * The formats of the note over the keyboard, only while it is edited (M10 (#136)). A button tells
 * whether its format is on at the selection.
 */
export function NoteBar({ editor: note }: { editor: NoteEditor }) {
  const { format, link, marker } = note
  if (link) return <LinkBar editor={note} link={link} />
  /** Runs a command of the editor, which keeps the focus and the selection. */
  const run = (command: (instance: EnrichedTextInputInstance) => void) => () => {
    if (note.editor.current) command(note.editor.current)
    note.changed()
  }
  return (
    <View
      accessibilityRole="toolbar"
      accessibilityLabel="Форматирование"
      testID="note-bar"
      style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 2 }}
    >
      <FormatButton
        label="Жирный"
        icon={Bold}
        active={format.bold}
        onPress={run((instance) => instance.toggleBold())}
      />
      <FormatButton
        label="Выделение"
        icon={Highlighter}
        active={format.highlight}
        onPress={run((instance) =>
          instance.setStyle({ backgroundColor: format.highlight ? null : marker }),
        )}
      />
      <FormatButton
        label="Ссылка"
        icon={Link}
        active={format.link}
        onPress={() => note.startLink()}
      />
      <FormatButton
        label="Маркированный список"
        icon={List}
        active={format.bullets}
        onPress={run((instance) => instance.toggleUnorderedList())}
      />
      <FormatButton
        label="Нумерованный список"
        icon={ListOrdered}
        active={format.numbers}
        onPress={run((instance) => instance.toggleOrderedList())}
      />
      <View style={{ flex: 1 }} />
      <Action label="Готово" variant="text" testID="note-done" onPress={() => void note.leave()} />
    </View>
  )
}
