import type { TaskLabel } from '@steady/task-sync'
import Plus from 'lucide-react-native/icons/plus'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'
import type { Labels } from '../model/labels'
import { LabelChips } from './label-chips'
import { LabelsSheet, type SetLabel } from './labels-sheet'

/** The section «Метки» of the details and the full form: the chips of the labels and «＋ Метка». */
export function LabelsField({
  value,
  labels,
  disabled = false,
  readOnly = false,
  onOpen,
  onSet,
}: {
  /** The labels the task has. */
  value: readonly TaskLabel[]
  labels: Labels
  disabled?: boolean
  /** The task takes no changes: only its labels show, if it has any. */
  readOnly?: boolean
  onOpen: () => void
  onSet: SetLabel
}) {
  const colors = useColors()
  const [choosing, setChoosing] = useState(false)
  const small = {
    color: colors['muted-foreground'],
    fontSize: typography.label.size - 1,
    fontWeight: '500',
  } as const
  // A task that takes no changes any more has no choice open once it takes them again.
  if (choosing && (readOnly || disabled)) setChoosing(false)
  if (readOnly && value.length === 0) return null
  return (
    <View
      style={{
        gap: spacing['space-1'],
        paddingTop: spacing['space-4'],
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: colors.foreground, fontSize: typography.label.size, fontWeight: '600' }}
      >
        Метки
      </Text>
      <LabelChips
        labels={value}
        disabled={disabled}
        onRemove={readOnly ? null : (label) => onSet(label, false)}
      >
        {!readOnly && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Добавить метку"
            accessibilityHint="Открывает выбор меток"
            accessibilityState={{ disabled }}
            disabled={disabled}
            testID="add-label"
            onPress={() => {
              onOpen()
              setChoosing(true)
            }}
            style={({ pressed }) => ({
              minHeight: touchTarget,
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing['space-1'],
              paddingHorizontal: spacing['space-1'],
              opacity: disabled ? 0.5 : pressed ? 0.6 : 1,
            })}
          >
            <Plus size={12} color={colors['muted-foreground']} />
            <Text style={small}>Метка</Text>
          </Pressable>
        )}
      </LabelChips>
      {choosing && (
        <LabelsSheet
          value={value}
          labels={labels}
          onSet={onSet}
          onClose={() => setChoosing(false)}
        />
      )}
    </View>
  )
}
