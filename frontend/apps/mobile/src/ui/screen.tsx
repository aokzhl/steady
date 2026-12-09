import type { PropsWithChildren } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { spacing, typography, useColors } from './theme'

export function Screen({ title, children }: PropsWithChildren<{ title: string }>) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={{
        padding: spacing['space-5'],
        paddingBottom: spacing['space-5'] + insets.bottom,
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
