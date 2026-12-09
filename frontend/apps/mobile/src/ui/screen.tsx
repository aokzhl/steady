import type { PropsWithChildren } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { spacing, typography, useColors } from './theme'

export function Screen({
  title,
  children,
  insetAdjustment = 'automatic',
}: PropsWithChildren<{ title: string; insetAdjustment?: 'automatic' | 'never' }>) {
  const colors = useColors()
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentInsetAdjustmentBehavior={insetAdjustment}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={{
        padding: spacing['space-5'],
        gap: spacing['space-5'],
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: colors.foreground, fontSize: typography.heading.size, fontWeight: '600' }}
      >
        {title}
      </Text>
      <View style={{ gap: spacing['space-3'] }}>{children}</View>
    </ScrollView>
  )
}
