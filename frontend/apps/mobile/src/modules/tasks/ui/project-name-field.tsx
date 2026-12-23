import { useEffect, useRef, useState } from 'react'
import {
  Keyboard,
  Pressable,
  useWindowDimensions,
  View,
  type TextInputInstance,
} from 'react-native'
import { Action } from '@/shared/ui/action'
import { TextField } from '@/shared/ui/text-field'
import { spacing, touchTarget } from '@/shared/ui/theme'
import type { NamePlace, ProjectNames } from '../model/project-names'

/**
 * The field of a project name in place of the name, with «Отмена». «Готово» on the keyboard and
 * leaving the field keep the name; one that could not be kept stays with what to do about it.
 */
export function ProjectNameField({
  names,
  id,
  place,
  label,
  placeholder,
  height,
  fontSize = 16,
}: {
  names: ProjectNames
  /** The key of the edit in `names`. */
  id: string
  place: NamePlace
  label: string
  placeholder?: string
  /** How high the mockups draw the field; its touch target reaches past it. */
  height: number
  fontSize?: number
}) {
  const field = useRef<TextInputInstance>(null)
  /**
   * How many times the field asked for the focus and has not heard of it yet. It gives the focus up
   * for a moment to ask for the keyboard again, so while it waits, a lost focus is not the user's.
   */
  const awaited = useRef(0)
  // Beside «Отмена» the largest text would have room for a few letters.
  const stacked = useWindowDimensions().fontScale > 1.6
  const edit = names.edits[id]
  const fresh = edit?.fresh ?? false
  const [opened] = useState(fresh)
  const latest = useRef(names)
  useEffect(() => {
    latest.current = names
  })
  useEffect(() => {
    if (!opened) return
    awaited.current = 1
    field.current?.focus()
    // A menu that is still closing may keep the keyboard from the field.
    const retry = setTimeout(() => {
      if (Keyboard.isVisible()) return
      awaited.current += 1
      field.current?.blur()
      field.current?.focus()
    }, 300)
    return () => clearTimeout(retry)
  }, [opened])
  // The drawer or the list was closed with the field in it.
  useEffect(() => () => latest.current.leave(id, place), [id, place])
  if (!edit) return null
  return (
    <View
      style={{
        flex: 1,
        alignSelf: 'stretch',
        flexDirection: stacked ? 'column' : 'row',
        alignItems: stacked ? 'stretch' : 'flex-start',
        gap: spacing['space-2'],
      }}
    >
      <Pressable
        // The field itself is what a screen reader reaches.
        accessible={false}
        onPress={() => field.current?.focus()}
        style={{
          flex: stacked ? undefined : 1,
          paddingVertical: Math.max(0, (touchTarget - height) / 2),
        }}
      >
        <TextField
          ref={field}
          label={label}
          labelHidden
          placeholder={placeholder}
          value={edit.text}
          error={edit.problem ?? undefined}
          editable={!edit.saving}
          selectTextOnFocus={fresh}
          returnKeyType="done"
          // An invalid name keeps the keyboard; the field goes away with a kept one.
          submitBehavior="submit"
          onChangeText={(text) => {
            // The field has the focus for certain, whatever it heard.
            awaited.current = 0
            names.type(id, text)
          }}
          onSubmitEditing={() => names.save(id)}
          onFocus={() => {
            awaited.current = Math.max(0, awaited.current - 1)
          }}
          onBlur={() => {
            if (awaited.current === 0) names.leave(id, place)
          }}
          testID="project-name"
          style={{ minHeight: height, paddingVertical: 0, borderRadius: 10, fontSize }}
        />
      </Pressable>
      <View style={{ minHeight: Math.max(height, touchTarget), justifyContent: 'center' }}>
        <Action
          label="Отмена"
          variant="quiet"
          centered
          testID="cancel-name"
          onPress={() => names.cancel(id)}
        />
      </View>
    </View>
  )
}
