import type { LucideIcon } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { dimensions, spacing, touchTarget, typography, useColors } from './theme'

export type ActionProps = {
  label: string
  /** The accessible name when it should say more than the visible label. */
  accessibilityLabel?: string
  onPress: () => void
  /** filled: the main action; secondary: a quiet surface; text: no surface. */
  variant?: 'filled' | 'secondary' | 'text'
  icon?: LucideIcon
  trailingIcon?: LucideIcon
  testID?: string
  disabled?: boolean
  /** Stretches the button across its row instead of hugging its label. */
  wide?: boolean
}

/** A button of variant A: one touch target high, its label scaling with the system text size. */
export function Action({
  label,
  accessibilityLabel = label,
  onPress,
  variant = 'filled',
  icon: Icon,
  trailingIcon: Trailing,
  testID,
  disabled = false,
  wide = false,
}: ActionProps) {
  const colors = useColors()
  const surface = {
    filled: { background: colors.primary, foreground: colors['primary-foreground'] },
    secondary: { background: colors.secondary, foreground: colors['secondary-foreground'] },
    text: { background: 'transparent', foreground: colors.primary },
  }[variant]
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touchTarget,
        alignSelf: wide ? 'stretch' : 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-4'],
        paddingVertical: spacing['space-2'],
        borderRadius: dimensions['surface-radius'] - 1,
        backgroundColor: surface.background,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
      })}
    >
      {Icon && <Icon size={dimensions['icon-small']} color={surface.foreground} />}
      <Text
        style={{
          color: surface.foreground,
          fontSize: typography.body.size + 1,
          lineHeight: typography.body.lineHeight + 2,
          fontWeight: '600',
          textAlign: 'center',
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
      {Trailing && (
        <View style={{ opacity: 0.7 }}>
          <Trailing size={dimensions['icon-small'] - 2} color={surface.foreground} />
        </View>
      )}
    </Pressable>
  )
}
