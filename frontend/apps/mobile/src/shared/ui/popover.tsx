import { useState, type PropsWithChildren } from 'react'
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Rect } from './menu'
import { useColors, useColorTheme } from './theme'
import { Window } from './window'

/** The room to the edges of the screen and to the button. */
const margin = 12
const gap = 8

/**
 * A panel under the button that opened it, centred on it as far as the screen allows. A tap outside or
 * the system back closes it. Content higher than the screen scrolls.
 */
export function Popover({
  anchor,
  label,
  width = 338,
  onClose,
  children,
}: PropsWithChildren<{
  /** Where the button sits in the window; null until it is measured, see `useMenuAnchor`. */
  anchor: Rect | null
  label: string
  width?: number
  onClose: () => void
}>) {
  const colors = useColors()
  const theme = useColorTheme()
  const insets = useSafeAreaInsets()
  const window = useWindowDimensions()
  const [drawn, setDrawn] = useState(false)
  const panelWidth = Math.min(width, window.width - 2 * margin)
  const centre = anchor ? anchor.x + anchor.width / 2 : window.width / 2
  const left = Math.min(
    Math.max(margin, centre - panelWidth / 2),
    window.width - margin - panelWidth,
  )
  const top = anchor ? anchor.y + anchor.height + gap : insets.top
  return (
    <Window
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Закрыть панель"
        onPress={onClose}
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        accessibilityLabel={label}
        onAccessibilityEscape={onClose}
        onLayout={() => setDrawn(true)}
        style={{
          position: 'absolute',
          top,
          left,
          width: panelWidth,
          maxHeight: window.height - top - insets.bottom - margin,
          borderWidth: 1,
          borderColor: colors.input,
          borderRadius: 23,
          backgroundColor: colors.popover,
          boxShadow: `0 10px 32px ${colors['shadow-color']}${theme === 'dark' ? 'B0' : '45'}`,
          // Shown once its place is known, so it never flashes at the wrong spot.
          opacity: anchor !== null && drawn ? 1 : 0,
        }}
      >
        <ScrollView alwaysBounceVertical={false} contentContainerStyle={{ padding: 14 }}>
          {children}
        </ScrollView>
      </View>
    </Window>
  )
}
