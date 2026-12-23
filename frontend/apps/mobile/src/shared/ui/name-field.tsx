import type { NameEdit } from '@steady/task-sync/name-keeper'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  BackHandler,
  Keyboard,
  Pressable,
  Text,
  useWindowDimensions,
  View,
  type TextInputInstance,
} from 'react-native'
import { useLeftField } from '@/shared/lib/left-field'
import type { NamePlace, TypedName } from '@/shared/lib/typed-name'
import { Action } from './action'
import { Alert } from './alert'
import { TextField } from './text-field'
import { spacing, touchTarget, useColors } from './theme'

type NameFieldProps = {
  names: TypedName
  /** Whose name it is, by its id; null of a new thing. */
  id: string | null
  place: NamePlace
  label: string
  placeholder?: string
  /** How high the mockups draw the field; its touch target reaches past it. */
  height: number
  fontSize?: number
}

/**
 * The field of a name in place of the name, with «Отмена», while `names` has it open there. «Готово»
 * on the keyboard and leaving the field keep the name; one that could not be kept stays with what to
 * do about it.
 */
export function NameField(props: NameFieldProps) {
  const { names, id, place } = props
  const edit = useSyncExternalStore(names.subscribe, names.state)
  // Another name may take the place of this one before the screen follows.
  return edit && names.isAt(id, place) ? <OpenField {...props} edit={edit} /> : null
}

function OpenField({
  names,
  id,
  place,
  edit,
  label,
  placeholder,
  height,
  fontSize = 16,
}: NameFieldProps & { edit: NameEdit }) {
  const field = useRef<TextInputInstance>(null)
  /**
   * How many times the field asked for the focus and has not heard of it yet. It gives the focus up
   * for a moment to ask for the keyboard again, so while it waits, a lost focus is not the user's.
   */
  const awaited = useRef(0)
  const leaving = useLeftField(() => names.leave(id, place))
  // Beside «Отмена» the largest text would have room for a few letters.
  const stacked = useWindowDimensions().fontScale > 1.6
  /** The user has just opened it; else a name that could not be kept waits in it. */
  const [opened] = useState(edit.problem === null && !edit.saving)
  const [typed, setTyped] = useState(false)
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
  useEffect(() => () => names.leave(id, place), [names, id, place])
  useEffect(() => {
    if (place !== 'heading') return
    // The system back gives up the name instead of leaving the app; the drawer asks for it itself.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      names.cancel()
      return true
    })
    return () => back.remove()
  }, [names, place])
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
          value={edit.name}
          error={edit.problem ?? undefined}
          editable={!edit.saving}
          selectTextOnFocus={opened && !typed}
          returnKeyType="done"
          // An invalid name keeps the keyboard; the field goes away with a kept one.
          submitBehavior="submit"
          onChangeText={(text) => {
            // The field has the focus for certain, whatever it heard.
            awaited.current = 0
            setTyped(true)
            names.change(text)
            leaving.typed()
          }}
          onSubmitEditing={() => void names.save(true)}
          onFocus={() => {
            awaited.current = Math.max(0, awaited.current - 1)
            leaving.entered()
          }}
          onBlur={() => {
            if (awaited.current === 0) leaving.left()
          }}
          testID="typed-name"
          style={{ minHeight: height, paddingVertical: 0, borderRadius: 10, fontSize }}
        />
      </Pressable>
      <View style={{ minHeight: Math.max(height, touchTarget), justifyContent: 'center' }}>
        <Action
          label="Отмена"
          variant="quiet"
          centered
          testID="cancel-name"
          onPress={names.cancel}
        />
      </View>
    </View>
  )
}

/** A name typed at `place` whose thing another device deleted meanwhile, until the user has read it. */
export function LostName({ names, place }: { names: TypedName; place: NamePlace }) {
  const colors = useColors()
  const lost = useSyncExternalStore(names.subscribe, names.lost)
  if (lost?.place !== place) return null
  return (
    <View style={{ gap: spacing['space-1'], paddingHorizontal: spacing['space-1'] }}>
      {lost.problem !== null && <Alert>{lost.problem}</Alert>}
      <Text selectable style={{ color: colors.foreground }}>
        {'Не сохранено: ' + lost.name.trim()}
      </Text>
      <Action
        label="Скрыть"
        variant="quiet"
        accessibilityLabel="Скрыть несохранённое название"
        testID="dismiss-lost-name"
        onPress={names.dismissLost}
      />
    </View>
  )
}
