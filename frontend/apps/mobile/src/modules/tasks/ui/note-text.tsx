import type { NoteLine, NoteSpan } from '@steady/task-sync'
import { parseNote } from '@steady/task-sync/task-note'
import { memo } from 'react'
import {
  Alert as SystemDialog,
  Linking,
  Platform,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import { typography, useColors } from '@/shared/ui/theme'

/** How far an item of a list begins, and where the middle of its bullet or number is. */
const items = { bullet: { indent: 20, middle: 7 }, numbered: { indent: 24, middle: 10 } }
const bulletSize = 5

/**
 * The lists of the editor as `NoteText` draws them. iOS puts the middle of a bullet at the margin, Android its
 * left edge; both put the middle of a number there.
 */
export const listStyle = {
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
 * gives it with `onEdit`; without it the note can only be read. A long note takes a while to draw, so
 * it is drawn anew only when it changes: `onEdit` has to stay the same.
 */
export const NoteText = memo(function NoteText({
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
})
