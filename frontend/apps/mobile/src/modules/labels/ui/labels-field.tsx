import type { TaskLabel } from '@steady/task-sync'
import Plus from 'lucide-react-native/icons/plus'
import { observer } from 'mobx-react-lite'
import { Pressable, Text, View } from 'react-native'
import { Alert } from '@/shared/ui/alert'
import { spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'
import type { LabelPicker } from '../model/label-picker'
import { LabelChips } from './label-chips'
import { createFailed, LabelsSheet } from './labels-sheet'

/**
 * The section «Метки» of the details and the full form: the chips of the labels and «＋ Метка», which
 * opens the sheet of `picker`. A name typed there that is no label yet is told here once the sheet is
 * closed.
 */
export const LabelsField = observer(function LabelsField({
  value,
  picker,
  disabled = false,
  blocked = null,
  onOpen,
}: {
  /** The labels the task has. */
  value: readonly TaskLabel[]
  picker: LabelPicker
  disabled?: boolean
  /** Why the task takes no changes: only its labels show then, if it has any. */
  blocked?: string | null
  onOpen: () => void
}) {
  const colors = useColors()
  const small = {
    color: colors['muted-foreground'],
    fontSize: typography.label.size - 1,
    fontWeight: '500',
  } as const
  const unsaved = picker.isOpen || picker.isCreating ? null : picker.unsaved
  if (blocked !== null && value.length === 0 && unsaved === null) return null
  const problem = blocked ?? (picker.isFailed ? createFailed : null)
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
        onRemove={blocked === null ? (label) => picker.set(label, false) : null}
      >
        {blocked === null && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Добавить метку"
            accessibilityHint="Открывает выбор меток"
            accessibilityState={{ disabled }}
            disabled={disabled}
            testID="add-label"
            onPress={() => {
              onOpen()
              picker.show()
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
      {unsaved !== null && (
        <>
          {problem !== null && <Alert>{problem}</Alert>}
          <Text style={{ color: colors.foreground }}>{'Не сохранено: ' + unsaved}</Text>
        </>
      )}
      {picker.isOpen && <LabelsSheet value={value} picker={picker} />}
    </View>
  )
})
