import ChevronDown from 'lucide-react-native/icons/chevron-down'
import type { ReactNode, Ref } from 'react'
import { Pressable, Text, type HostInstance } from 'react-native'
import { largestValue, spacing, touchTarget, typography, useColors } from './theme'

/** How high the mockups draw it. */
const height = 30
/** The space around the value, which stands in line with the text above it all the same. */
const outset = 5

type ValuePickProps = {
  icon?: ReactNode
  text: string
  /** What it is and what is chosen: «Проект: Личное». */
  accessibilityLabel: string
  /** What a tap opens. */
  accessibilityHint: string
  disabled?: boolean
  testID: string
  onPress: () => void
  /** The pressable view, for a menu that opens beside it. */
  ref?: Ref<HostInstance>
}

/** A value in a line of text that a tap changes, in a sheet or a menu. */
export const ValuePick = ({ icon, text, disabled = false, ...props }: ValuePickProps) => {
  const colors = useColors()
  return (
    <Pressable
      {...props}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      // The title stands right above it.
      hitSlop={{ top: 2, bottom: touchTarget - height - 2 }}
      style={({ pressed }) => ({
        flexShrink: 1,
        minHeight: height,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-1'],
        marginHorizontal: -outset,
        paddingHorizontal: outset,
        borderRadius: 8,
        backgroundColor: pressed ? colors.secondary : 'transparent',
        opacity: disabled ? 0.5 : 1,
      })}
    >
      {icon}
      <Text
        numberOfLines={2}
        maxFontSizeMultiplier={largestValue}
        style={{
          flexShrink: 1,
          color: colors.foreground,
          fontSize: typography.label.size,
          lineHeight: typography.label.lineHeight,
          fontVariant: ['tabular-nums'],
        }}
      >
        {text}
      </Text>
      <ChevronDown size={12} color={colors['muted-foreground']} />
    </Pressable>
  )
}
