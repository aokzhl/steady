import type { LucideIcon } from 'lucide-react-native'
import { Pressable } from 'react-native'
import { dimensions, touchTarget, useColors } from './theme'

/** A button that shows only an icon; its label is its accessible name. */
export function IconButton({
  label,
  icon: Icon,
  onPress,
  filled = false,
  testID,
}: {
  label: string
  icon: LucideIcon
  onPress: () => void
  /** Fills the icon with its colour, as ▶ is drawn. */
  filled?: boolean
  testID?: string
}) {
  const colors = useColors()
  const color = filled ? colors['muted-foreground'] : colors.foreground
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        width: touchTarget,
        height: touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: touchTarget / 2,
        backgroundColor: pressed ? colors.accent : 'transparent',
      })}
    >
      <Icon
        size={filled ? dimensions['icon-small'] : dimensions['icon-control']}
        color={color}
        fill={filled ? color : 'none'}
      />
    </Pressable>
  )
}
