import type { LucideProps } from 'lucide-react-native'
import type { ComponentType, Ref } from 'react'
import { Pressable, type HostInstance } from 'react-native'
import { dimensions, touchTarget, useColors } from './theme'

/** A button that shows only an icon; its label is its accessible name. */
export function IconButton({
  label,
  icon: Icon,
  onPress,
  subtle = false,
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
  iconSize?: number
  disabled?: boolean
  testID?: string
  /** The pressable view, for a menu that opens beside the button. */
  ref?: Ref<HostInstance>
}) {
  const colors = useColors()
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        width: touchTarget,
        height: touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 12,
        backgroundColor: pressed ? colors.accent : 'transparent',
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Icon size={iconSize} color={subtle ? colors['muted-foreground'] : colors.foreground} />
    </Pressable>
  )
}
