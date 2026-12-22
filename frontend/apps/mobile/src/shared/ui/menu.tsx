import type { LucideIcon } from 'lucide-react-native'
import { useState, type PropsWithChildren, type ReactNode, type RefObject } from 'react'
import {
  Modal,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type HostInstance,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { dimensions, spacing, touchTarget, typography, useColors } from './theme'

export type Rect = { x: number; y: number; width: number; height: number }

/** Where a trigger sits in the window, so a menu can open beside it. */
export function measureAnchor(trigger: RefObject<HostInstance | null>, done: (rect: Rect) => void) {
  trigger.current?.measureInWindow((x, y, width, height) => done({ x, y, width, height }))
}

const gap = 4

/**
 * A small menu that opens at its trigger, its end aligned with the trigger's end as far as the
 * screen allows: below it, or above it when the screen has no room left. A tap outside or the system back closes it. The
 * close target stays a button for screen readers, beside the menu's items. Items higher than the
 * screen, as with the largest font, scroll.
 */
export function Menu({
  anchor,
  label,
  width = 224,
  onClose,
  children,
}: PropsWithChildren<{
  anchor: Rect | null
  label: string
  width?: number
  onClose: () => void
}>) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const window = useWindowDimensions()
  const [height, setHeight] = useState<number | null>(null)
  const menuWidth = Math.min(width, window.width - 2 * spacing['space-2'])
  // The end of the trigger, unless the menu would leave the screen on the left.
  const left = anchor
    ? Math.min(
        Math.max(spacing['space-2'], anchor.x + anchor.width - menuWidth),
        window.width - spacing['space-2'] - menuWidth,
      )
    : spacing['space-2']
  const below = anchor ? anchor.y + anchor.height + gap : insets.top + spacing['space-8']
  const fitsBelow = height === null || below + height <= window.height - insets.bottom
  const top = fitsBelow || !anchor ? below : Math.max(insets.top, anchor.y - gap - height!)
  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Закрыть меню"
        onPress={onClose}
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <View
        accessibilityRole="menu"
        accessibilityLabel={label}
        onAccessibilityEscape={onClose}
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          top,
          left,
          width: menuWidth,
          maxHeight: window.height - insets.top - insets.bottom,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 10,
          backgroundColor: colors.popover,
          shadowColor: colors['shadow-color'],
          shadowOpacity: 0.18,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 6,
          // Shown once its place is known, so it never flashes at the wrong spot.
          opacity: anchor !== null && height !== null ? 1 : 0,
        }}
      >
        <ScrollView
          alwaysBounceVertical={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: spacing['space-1'] }}
        >
          {children}
        </ScrollView>
      </View>
    </Modal>
  )
}

/** A menu item that is not available yet, with a caption that says when. */
export function MenuItem({
  label,
  caption,
  icon: Icon,
}: {
  label: string
  caption: string
  icon: LucideIcon
}) {
  const colors = useColors()
  return (
    <View
      accessible
      accessibilityRole="menuitem"
      accessibilityLabel={`${label}, ${caption.toLowerCase()}`}
      accessibilityState={{ disabled: true }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-2'],
        paddingVertical: 6,
      }}
    >
      <Icon size={dimensions['icon-small']} color={colors['muted-foreground']} />
      <View style={{ flex: 1 }}>
        <Text
          style={{
            color: colors['popover-foreground'],
            fontSize: typography.body.size + 1,
            lineHeight: typography.body.lineHeight,
          }}
        >
          {label}
        </Text>
        <Text
          style={{
            color: colors['muted-foreground'],
            fontSize: typography.caption.size,
            lineHeight: typography.caption.lineHeight,
          }}
        >
          {caption}
        </Text>
      </View>
    </View>
  )
}

/** One of the values a menu chooses from; a dot marks the current one. */
export function MenuChoice({
  label,
  icon,
  selected,
  onPress,
}: {
  label: string
  icon: ReactNode
  selected: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingLeft: spacing['space-3'],
        paddingRight: spacing['space-1'],
        borderRadius: 7,
        backgroundColor: pressed ? colors.accent : 'transparent',
      })}
    >
      <View
        style={{
          width: 8,
          height: 8,
          marginRight: spacing['space-1'],
          borderRadius: 4,
          backgroundColor: selected ? colors['popover-foreground'] : 'transparent',
        }}
      />
      {icon}
      <Text
        style={{
          flex: 1,
          color: colors['popover-foreground'],
          fontSize: typography.body.size + 1,
          lineHeight: typography.body.lineHeight,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export function MenuSeparator() {
  const colors = useColors()
  return (
    <View
      style={{
        height: 1,
        marginVertical: spacing['space-1'],
        marginHorizontal: -spacing['space-1'],
        backgroundColor: colors.border,
      }}
    />
  )
}
