import type { LucideIcon } from 'lucide-react-native'
import X from 'lucide-react-native/icons/x'
import { useEffect, useState, type PropsWithChildren } from 'react'
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { IconButton } from './icon-button'
import { backdrop, dimensions, motion, spacing, touchTarget, typography, useColors } from './theme'

/** How high the phone mockups draw an item; the touch target reaches past it on Android. */
const itemHeight = 44

/**
 * A panel from the left edge of the screen over a dimmed backdrop, such as the lists of the
 * tasks. ×, a tap on the backdrop and the system back close it.
 */
export function Drawer({
  title,
  closeLabel,
  onClose,
  children,
}: PropsWithChildren<{ title: string; closeLabel: string; onClose: () => void }>) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const window = useWindowDimensions()
  const width = Math.min(window.width * 0.86, 356) + insets.left
  const [hidden] = useState(() => new Animated.Value(1))
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) =>
      Animated.timing(hidden, {
        toValue: 0,
        duration: reduced ? 0 : motion['motion-disclosure'],
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(),
    )
  }, [hidden])
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable
        // Screen readers close the drawer with its own ×, so the backdrop stays silent.
        accessible={false}
        importantForAccessibility="no"
        onPress={onClose}
        testID="drawer-backdrop"
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: backdrop,
        }}
      />
      <Animated.View
        accessibilityViewIsModal
        // VoiceOver reaches only the panel, so its escape gesture closes the drawer.
        onAccessibilityEscape={onClose}
        style={{
          flex: 1,
          width,
          paddingTop: insets.top + spacing['space-2'],
          paddingLeft: insets.left,
          borderTopRightRadius: 22,
          borderBottomRightRadius: 22,
          borderRightWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.card,
          transform: [
            { translateX: hidden.interpolate({ inputRange: [0, 1], outputRange: [0, -width] }) },
          ],
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingTop: spacing['space-1'] + 2,
            paddingBottom: spacing['space-1'] / 2,
            paddingLeft: spacing['space-4'],
            paddingRight: spacing['space-3'],
          }}
        >
          <Text
            accessibilityRole="header"
            style={{
              flex: 1,
              color: colors.foreground,
              fontSize: 18,
              fontWeight: '600',
              letterSpacing: -0.54,
            }}
          >
            {title}
          </Text>
          <IconButton
            label={closeLabel}
            icon={X}
            iconSize={dimensions['icon-small']}
            onPress={onClose}
            testID="close-drawer"
          />
        </View>
        <ScrollView
          contentContainerStyle={{
            gap: 2,
            paddingTop: spacing['space-1'],
            paddingHorizontal: spacing['space-3'],
            paddingBottom: insets.bottom + spacing['space-4'],
          }}
        >
          {children}
        </ScrollView>
      </Animated.View>
    </Modal>
  )
}

/** A line that sets the last items of the drawer apart, as the phone mockups space it. */
export function DrawerDivider() {
  const colors = useColors()
  return (
    <View
      style={{
        height: 1,
        marginTop: spacing['space-5'] - 2,
        marginBottom: spacing['space-2'] + 1,
        backgroundColor: colors.border,
      }}
    />
  )
}

/** An item of the drawer: its icon, name and, unless zero, a count at the end. */
export function DrawerItem({
  label,
  icon: Icon,
  count,
  countLabel,
  selected,
  onPress,
  testID,
}: {
  label: string
  icon: LucideIcon
  count: number
  /** What the count means, for a screen reader: «открытых». */
  countLabel: string
  /** The item is the one on screen. */
  selected: boolean
  onPress: () => void
  testID?: string
}) {
  const colors = useColors()
  const color = selected ? colors.primary : colors['muted-foreground']
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? `${label}, ${countLabel}: ${count}` : label}
      accessibilityState={{ selected }}
      testID={testID}
      onPress={onPress}
      hitSlop={{ top: (touchTarget - itemHeight) / 2, bottom: (touchTarget - itemHeight) / 2 }}
      style={({ pressed }) => ({
        minHeight: itemHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        paddingVertical: spacing['space-1'],
        paddingLeft: spacing['space-3'],
        paddingRight: spacing['space-2'],
        borderRadius: 12,
        backgroundColor: selected ? colors.active : pressed ? colors.accent : 'transparent',
      })}
    >
      <Icon size={15} color={color} />
      <Text style={{ flex: 1, color, fontSize: typography.label.size, fontWeight: '500' }}>
        {label}
      </Text>
      {count > 0 && (
        <Text style={{ color, fontSize: 12, fontWeight: '500', fontVariant: ['tabular-nums'] }}>
          {count}
        </Text>
      )}
    </Pressable>
  )
}
