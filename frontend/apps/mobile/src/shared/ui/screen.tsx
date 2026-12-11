import type { PropsWithChildren } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native'
import { spacing, typography, useColors } from './theme'

export function Screen({
  title,
  children,
  insetAdjustment = 'automatic',
}: PropsWithChildren<{ title: string; insetAdjustment?: 'automatic' | 'never' }>) {
  const colors = useColors()
  // On iOS, a ScrollView that adjusts its insets to the keyboard scrolls on every keyboard change,
  // even on a screen hidden under the next one. React Native clamps that scroll to the content
  // inset without the header part of the automatic adjustment, so the title and the first rows
  // would end up under the navigation header. Under a header, the keyboard shortens the screen.
  const underHeader = insetAdjustment === 'automatic'
  const content = (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentInsetAdjustmentBehavior={insetAdjustment}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets={!underHeader}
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
  if (!underHeader) return content
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: colors.background }}
    >
      {content}
    </KeyboardAvoidingView>
  )
}
