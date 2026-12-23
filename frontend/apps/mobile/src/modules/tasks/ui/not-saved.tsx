import { Pressable, Text } from 'react-native'
import { spacing, typography, useColors } from '@/shared/ui/theme'

/** Tells that the draft was not written, and writes it again. */
export function NotSaved({ testID, onRetry }: { testID: string; onRetry: () => void }) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Не сохранено. Повторить"
      testID={testID}
      onPress={onRetry}
      hitSlop={spacing['space-3']}
      style={{ alignSelf: 'flex-start' }}
    >
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={{ color: colors.destructive, fontSize: typography.label.size }}
      >
        Не сохранено · Повторить
      </Text>
    </Pressable>
  )
}
