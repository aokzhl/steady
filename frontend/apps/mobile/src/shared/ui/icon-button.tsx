import type { LucideProps } from 'lucide-react-native'
import type { ComponentType, Ref } from 'react'
import { type HostInstance } from 'react-native'
import { Press } from './press'
import { controlHeight, dimensions, touchSlop, touchTarget, useColors } from './theme'

/** How wide the phone mockups draw the button on a surface; its touch target is larger. */
const filledWidth = 32

/** A button that shows only an icon; its label is its accessible name. */
export function IconButton({
  label,
  icon: Icon,
  onPress,
  subtle = false,
  filled = false,
  isOn,
  iconSize = subtle ? dimensions['icon-small'] - 2 : dimensions['icon-control'],
  disabled = false,
  testID,
  ref,
}: {
  label: string
  icon: ComponentType<LucideProps>
  onPress: () => void
  /** A smaller, muted icon, as a row's ▶ is drawn. */
  subtle?: boolean
  /** On a quiet surface, as the buttons beside it are drawn. */
  filled?: boolean
  /** Whether what it shows is open, for a button that also closes it. */
  isOn?: boolean
  iconSize?: number
  disabled?: boolean
  testID?: string
  /** The pressable view, for a menu that opens beside the button. */
  ref?: Ref<HostInstance>
}) {
  const colors = useColors()
  const slop = (touchTarget - filledWidth) / 2
  return (
    <Press
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, ...(isOn === undefined ? {} : { selected: isOn }) }}
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      hitSlop={filled ? { left: slop, right: slop, top: touchSlop, bottom: touchSlop } : undefined}
      style={({ pressed }) => ({
        width: filled ? filledWidth : touchTarget,
        height: filled ? controlHeight : touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 12,
        backgroundColor: pressed
          ? colors.accent
          : isOn
            ? colors.active
            : filled
              ? colors.secondary
              : 'transparent',
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Icon
        size={iconSize}
        color={subtle && !isOn ? colors['muted-foreground'] : colors.foreground}
      />
    </Press>
  )
}
