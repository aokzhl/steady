import { noteLink } from '@steady/task-sync/task-note'
import Bold from 'lucide-react-native/icons/bold'
import Highlighter from 'lucide-react-native/icons/highlighter'
import Link from 'lucide-react-native/icons/link'
import List from 'lucide-react-native/icons/list'
import ListOrdered from 'lucide-react-native/icons/list-ordered'
import type { LucideIcon } from 'lucide-react-native'
import { useRef, useState } from 'react'
import { Pressable, View } from 'react-native'
import type { EnrichedTextInputInstance } from 'react-native-enriched-html'
import { Action } from '@/shared/ui/action'
import { TextField } from '@/shared/ui/text-field'
import { controlHeight, spacing, touchSlop, useColors } from '@/shared/ui/theme'
import type { LinkInput, NoteEditor } from '../model/note-editor'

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
    if (done.current) return
    done.current = true
    const instance = note.editor.current
    note.endLink()
    if (instance) change(instance)
    note.onFormat()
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
          if (done.current) note.linkLeft()
          // The user went on to another field.
          else void note.leave()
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
    note.onFormat()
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
