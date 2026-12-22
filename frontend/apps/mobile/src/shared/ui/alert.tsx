import { Text } from 'react-native'
import { useColors } from './theme'

/** An error the screen reader announces, such as a failed write. */
export function Alert({ children }: { children: string }) {
  const colors = useColors()
  return (
    <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
      {children}
    </Text>
  )
}
