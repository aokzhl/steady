import type { TaskLabel } from '@steady/task-sync'
import { labelChoices, labelNamed, labelNameProblem, takesLinks } from '@steady/task-sync/label'
import { useMutation } from '@tanstack/react-query'
import Plus from 'lucide-react-native/icons/plus'
import { useState } from 'react'
import { Keyboard, Pressable, Text, View } from 'react-native'
import { command } from '@/modules/task-space'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { Sheet } from '@/shared/ui/sheet'
import { TextField } from '@/shared/ui/text-field'
import { dimensions, touchTarget, typography, useColors } from '@/shared/ui/theme'
import type { Labels } from '../model/labels'
import { LabelRow } from './label-row'

/** Gives a task a label or takes it away; every choice is kept at once. */
export type SetLabel = (label: TaskLabel, assigned: boolean) => void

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
  labels,
  onSet,
  onClose,
}: {
  /** The labels the task has. */
  value: readonly TaskLabel[]
  labels: Labels
  onSet: SetLabel
  onClose: () => void
}) {
  const colors = useColors()
  const has = ({ id }: TaskLabel) => value.some((label) => label.id === id)
  const offered = (labels.all ?? []).filter((label) => takesLinks(label) || has(label))
  // Without any label there is nothing to do but to type.
  const [autoFocus] = useState(offered.length === 0)
  const [typed, setTyped] = useState('')
  const { matches, create } = labelChoices(offered, typed)
  const empty = typed.trim() === ''
  const named = empty ? null : labelNamed(offered, typed)
  const problem = empty || named ? null : labelNameProblem(typed, offered)
  const creation = useMutation({
    mutationFn: labels.create,
    // The sheet may be closed by then: the task still gets the label.
    onSuccess(label, name) {
      onSet(label, true)
      setTyped((text) => (text === name ? '' : text))
    },
    ...command,
  })
  const onMovingRow = useMovingRows()
  const createTyped = () =>
    // Once the label is there, the whole list comes back under the finger.
    void onMovingRow(() =>
      creation.mutateAsync(typed).then(
        () => true,
        () => false,
      ),
    )
  const toggle = (label: TaskLabel) =>
    void onMovingRow(async () => {
      onSet(label, !has(label))
      // The rows stay where they are.
      return false
    })

  /** «Готово» of the keyboard takes only what is clear: the label of this very name, or a new one. */
  function submit() {
    if (named) {
      onSet(named, true)
      setTyped('')
    } else if (create !== null && matches.length === 0) createTyped()
    else Keyboard.dismiss()
  }

  return (
    <Sheet
      title="Метки"
      onClose={onClose}
      action={null}
      testID="labels-sheet"
      footer={
        <View style={{ flex: 1 }}>
          <Action wide label="Готово" testID="labels-done" onPress={onClose} />
        </View>
      }
    >
      <TextField
        label="Найти или создать метку"
        labelHidden
        placeholder="Найти или создать метку"
        value={typed}
        error={problem ?? undefined}
        autoFocus={autoFocus}
        returnKeyType="done"
        submitBehavior="submit"
        onChangeText={setTyped}
        onSubmitEditing={submit}
        testID="label-name"
      />
      {creation.isError && <Alert>Не удалось создать метку. Повторите попытку.</Alert>}
      <View>
        {matches.map((label, index) => (
          <LabelRow
            key={label.id}
            label={label}
            first={index === 0}
            checked={has(label)}
            onPress={() => toggle(label)}
          />
        ))}
        {create !== null && (
          <CreateRow
            name={create}
            first={matches.length === 0}
            disabled={creation.isPending}
            onPress={createTyped}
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
