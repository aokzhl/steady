import Check from 'lucide-react-native/icons/check'
import { useEffect, useMemo, useRef } from 'react'
import { Platform, Pressable, Text, View, type HostInstance } from 'react-native'
import { EnrichedTextInput } from 'react-native-enriched-html'
import { useReveal } from '@/shared/lib/reveal'
import { Alert } from '@/shared/ui/alert'
import { noteMarkers, spacing, typography, useColors } from '@/shared/ui/theme'
import type { NoteEditor } from '../model/note-editor'
import { listStyle, NoteText } from './note-text'

const placeholder = 'Добавить заметку'
const noIndicators: string[] = []
/** The ring around the note while it is edited, as the mockups draw it. */
const ringWidth = 3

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
  const { opened, marker, draw } = note
  const isOpen = opened !== null
  useEffect(() => (isOpen ? draw() : undefined), [isOpen, draw])
  const box = useRef<HostInstance>(null)
  const reveal = useReveal()
  useEffect(() => {
    // As it is opened, and once more as the keyboard comes over it.
    if (isOpen) reveal(box)
  }, [isOpen, reveal])
  // The same object keeps the editor from styling the whole note anew with every letter.
  const htmlStyle = useMemo(
    () => ({
      a: { color: colors.primary, textDecorationLine: 'underline' as const },
      ul: { ...listStyle.ul, bulletColor: colors['muted-foreground'] },
      ol: { ...listStyle.ol, markerColor: colors['muted-foreground'] },
    }),
    [colors],
  )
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
        {note.unread ? (
          <NoteStatus status="failed" onRetry={note.retry} />
        ) : (
          status && <NoteStatus status={status} onRetry={onRetry} />
        )}
      </View>
      {readOnly && !opened ? (
        <View testID="note">
          <NoteText note={text} marker={marker} onEdit={null} />
        </View>
      ) : (
        <Pressable
          ref={box}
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
                htmlStyle={htmlStyle}
                style={{
                  ...body,
                  flexGrow: 1,
                  minHeight: 88,
                  paddingVertical: spacing['space-2'],
                  paddingHorizontal: spacing['space-3'],
                  color: colors.foreground,
                }}
                onBlur={note.blurred}
                onChangeText={({ nativeEvent }) => note.onText(nativeEvent.value)}
                {...(note.follows
                  ? {
                      onChangeHtml: ({ nativeEvent }: { nativeEvent: { value: string } }) =>
                        note.onHtml(nativeEvent.value),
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
