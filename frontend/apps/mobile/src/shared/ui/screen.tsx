import type { PropsWithChildren, ReactNode } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { screenTitle, spacing, typography, useColors } from './theme'

/**
 * A screen under its own top bar. The bar stays in place while the content scrolls; the
 * keyboard shortens the content on iOS, and Android resizes the window for it.
 */
export function Screen({ bar, children }: PropsWithChildren<{ bar: ReactNode }>) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ flex: 1, backgroundColor: colors.workspace }}>
      {bar}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingTop: spacing['space-3'],
            paddingBottom: insets.bottom + spacing['space-6'],
            paddingLeft: Math.max(insets.left, spacing['space-4']),
            paddingRight: Math.max(insets.right, spacing['space-4']),
            gap: spacing['space-4'],
          }}
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}

/** The heading of a screen: a caption such as the date above the large title. */
export function ScreenHeading({ caption, title }: { caption?: string; title: string }) {
  const colors = useColors()
  return (
    <View style={{ paddingHorizontal: spacing['space-1'], paddingBottom: spacing['space-1'] }}>
      {caption ? (
        <Text
          style={{
            color: colors['muted-foreground'],
            fontSize: typography.label.size - 1,
            lineHeight: typography.label.lineHeight - 1,
            fontWeight: '500',
          }}
        >
          {caption}
        </Text>
      ) : null}
      <Text
        accessibilityRole="header"
        maxFontSizeMultiplier={1.5}
        style={{
          marginTop: spacing['space-1'],
          color: colors.foreground,
          fontSize: screenTitle.size,
          lineHeight: screenTitle.lineHeight,
          // The mockups draw Android's title a little lighter and less tight than iPhone's.
          fontWeight: Platform.OS === 'ios' ? '700' : '600',
          letterSpacing: screenTitle.size * (Platform.OS === 'ios' ? -0.055 : -0.04),
        }}
      >
        {title}
      </Text>
    </View>
  )
}
