import type { TaskLabel } from '@steady/task-sync'
import { labelChoices, labelNamed, labelNameProblem } from '@steady/task-sync/label'
import Plus from 'lucide-react-native/icons/plus'
import { useRef, useState } from 'react'
import { Keyboard, Pressable, Text, View, type TextInputInstance } from 'react-native'
import { showKeyboard } from '@/shared/lib/show-keyboard'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { Sheet } from '@/shared/ui/sheet'
import { TextField } from '@/shared/ui/text-field'
import { dimensions, touchTarget, typography, useColors } from '@/shared/ui/theme'
import type { LabelPicker } from '../model/label-picker'
import { LabelRow } from './label-row'

/** Why the typed name is no label yet. */
export const createFailed = 'Не удалось создать метку. Повторите попытку.'

/** «Создать «…»» under the labels that have what was typed in their names. */
function CreateRow({
  name,
  first,
  disabled,
  onPress,
}: {
  name: string
  first: boolean
  disabled: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Создать метку «${name}»`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID="create-label"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 6,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.border,
        backgroundColor: pressed ? colors.accent : 'transparent',
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Plus size={dimensions['icon-small']} color={colors['muted-foreground']} />
      <Text style={{ flex: 1, color: colors.foreground, fontSize: 15 }}>{`Создать «${name}»`}</Text>
    </Pressable>
  )
}

/**
 * The sheet that chooses the labels of a task: the ones with what was typed in their names, those it
 * has checked, and «Создать «…»» when none has that name.
 */
export function LabelsSheet({
  value,
  picker,
}: {
  /** The labels the task has. */
  value: readonly TaskLabel[]
  picker: LabelPicker
}) {
  const colors = useColors()
  const field = useRef<TextInputInstance>(null)
  const { offered, typed } = picker
  // Without any label there is nothing to do but to type.
  const [typesFirst] = useState(offered.length === 0)
  const { matches, create } = labelChoices(offered, typed)
  const empty = typed.trim() === ''
  const named = empty ? null : labelNamed(offered, typed)
  const problem = empty || named ? null : labelNameProblem(typed, offered)
  const has = ({ id }: TaskLabel) => value.some((label) => label.id === id)

  /** «Готово» of the keyboard takes only what is clear: the label of this very name, or a new one. */
  function submit() {
    if (named) {
      picker.set(named, true)
      picker.type('')
    } else if (create !== null && matches.length === 0) picker.create()
    else Keyboard.dismiss()
  }

  return (
    <Sheet
      title="Метки"
      onClose={picker.close}
      action={null}
      testID="labels-sheet"
      onShow={() => {
        if (typesFirst) showKeyboard(field)
      }}
      footer={
        <View style={{ flex: 1 }}>
          <Action wide label="Готово" testID="labels-done" onPress={picker.close} />
        </View>
      }
    >
      <TextField
        ref={field}
        label="Найти или создать метку"
        labelHidden
        placeholder="Найти или создать метку"
        value={typed}
        error={problem ?? undefined}
        autoFocus={typesFirst}
        returnKeyType="done"
        submitBehavior="submit"
        onChangeText={picker.type}
        onSubmitEditing={submit}
        testID="label-name"
      />
      {picker.failed && <Alert>{createFailed}</Alert>}
      <View>
        {matches.map((label, index) => (
          <LabelRow
            key={label.id}
            label={label}
            first={index === 0}
            checked={has(label)}
            onPress={() => picker.set(label, !has(label))}
          />
        ))}
        {create !== null && (
          <CreateRow
            name={create}
            first={matches.length === 0}
            disabled={picker.creating}
            onPress={picker.create}
          />
        )}
        {offered.length === 0 && empty && (
          <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
            Меток пока нет. Введите название первой.
          </Text>
        )}
      </View>
    </Sheet>
  )
}
