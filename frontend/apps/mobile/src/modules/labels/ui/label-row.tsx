import type { TaskLabel } from '@steady/task-sync'
import Hash from 'lucide-react-native/icons/hash'
import { Pressable, Text } from 'react-native'
import { CheckboxSquare, useAsked } from '@/shared/ui/checkbox'
import { dimensions, spacing, touchTarget, useColors } from '@/shared/ui/theme'

/** A label in a sheet that chooses among them: the whole row is its checkbox. */
export function LabelRow({
  label,
  checked,
  disabled = false,
  first,
  onPress,
}: {
  label: TaskLabel
  checked: boolean
  disabled?: boolean
  /** A line sets every other row apart from the one above. */
  first: boolean
  onPress: () => void
}) {
  const colors = useColors()
  const [asked, ask] = useAsked()
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label.name}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      testID="label-choice"
      onPress={() => {
        ask(!checked)
        onPress()
      }}
      style={({ pressed }) => ({
        minHeight: touchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingLeft: 6,
        paddingRight: spacing['space-1'],
        paddingVertical: spacing['space-1'],
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.border,
        backgroundColor: pressed ? colors.accent : 'transparent',
        opacity: disabled ? 0.6 : 1,
      })}
    >
      <Hash size={dimensions['icon-small']} color={colors['muted-foreground']} />
      <Text style={{ flex: 1, color: colors.foreground, fontSize: 15 }}>{label.name}</Text>
      <CheckboxSquare checked={checked} asked={asked} />
    </Pressable>
  )
}
