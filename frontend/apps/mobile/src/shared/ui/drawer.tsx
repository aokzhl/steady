import type { LucideIcon } from 'lucide-react-native'
import X from 'lucide-react-native/icons/x'
import { type PropsWithChildren, type ReactNode, type Ref } from 'react'
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type HostInstance,
} from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useComing } from './coming'
import { IconButton } from './icon-button'
import { NoticeBar, type useNotice } from './notice'
import {
  backdrop,
  dimensions,
  leastScroll,
  spacing,
  touchTarget,
  typography,
  useColors,
} from './theme'
import { Turned } from './turned'
import { Window } from './window'

/** How high the phone mockups draw an item; the touch target reaches past it on Android. */
const itemHeight = 44

type DrawerProps = PropsWithChildren<{
  title: string
  closeLabel: string
  onClose: () => void
  onBack?: () => void
  /** The notice of the screen, which the drawer shows at its bottom while it covers the screen. */
  notice?: ReturnType<typeof useNotice>
}>

/**
 * A panel from the left edge of the screen over a dimmed backdrop, such as the lists of the
 * tasks. ×, a tap on the backdrop and the system back close it; `onBack` can give the back another
 * meaning. The keyboard shortens it, so a field in it stays in view.
 */
export function Drawer(props: DrawerProps) {
  return (
    <Window onRequestClose={props.onBack ?? props.onClose}>
      <OpenDrawer {...props} />
    </Window>
  )
}

function OpenDrawer({ title, closeLabel, onClose, notice, children }: DrawerProps) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const window = useWindowDimensions()
  const width = Math.min(window.width * 0.86, 356) + insets.left
  const { shown, slides, still } = useComing()
  const dimmed = useAnimatedStyle(() => ({ opacity: shown.get() }))
  const place = useAnimatedStyle(() => ({
    opacity: slides ? 1 : shown.get(),
    transform: [{ translateX: slides ? (shown.get() - 1) * width : 0 }],
  }))
  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: backdrop }, dimmed]}>
        <Pressable
          // Screen readers close the drawer with its own ×, so the backdrop stays silent.
          accessible={false}
          importantForAccessibility="no"
          onPress={onClose}
          testID="drawer-backdrop"
          style={{ flex: 1 }}
        />
      </Animated.View>
      <Animated.View
        nativeID={still}
        accessibilityViewIsModal
        // VoiceOver reaches only the panel, so its escape gesture closes the drawer.
        onAccessibilityEscape={onClose}
        style={[
          {
            flex: 1,
            width,
            paddingTop: insets.top + spacing['space-2'],
            paddingLeft: insets.left,
            borderTopRightRadius: 22,
            borderBottomRightRadius: 22,
            borderRightWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
          },
          place,
        ]}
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
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <ScrollView
            style={{ minHeight: leastScroll }}
            // A tap on an item opens it at once, also while a name is typed.
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              gap: 2,
              paddingTop: spacing['space-1'],
              paddingHorizontal: spacing['space-3'],
              paddingBottom: insets.bottom + spacing['space-4'],
            }}
          >
            {children}
          </ScrollView>
          {notice && (
            <View
              style={
                notice.text !== null && {
                  alignItems: 'flex-start',
                  paddingTop: spacing['space-2'],
                  paddingHorizontal: spacing['space-4'],
                  paddingBottom: insets.bottom + spacing['space-3'],
                }
              }
            >
              <NoticeBar notice={notice} sheet />
            </View>
          )}
        </KeyboardAvoidingView>
      </Animated.View>
    </>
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

/** The heading of a group of items, with what stands at its end, such as «＋». */
export function DrawerHeading({ title, children }: PropsWithChildren<{ title: string }>) {
  const colors = useColors()
  return (
    <View
      style={{
        minHeight: 34,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        marginTop: spacing['space-5'] - 2,
        marginBottom: spacing['space-1'],
        paddingLeft: 9,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ color: colors['muted-foreground'], fontSize: 11, fontWeight: '600' }}
      >
        {title}
      </Text>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>{children}</View>
    </View>
  )
}

/** An item of the drawer: its icon, name and, unless zero, a count at the end. */
export function DrawerItem({
  label,
  icon: Icon,
  glyph,
  count,
  countLabel,
  selected = false,
  expanded,
  problem = null,
  menu,
  end,
  onPress,
  testID,
  ref,
}: {
  label: string
  icon?: LucideIcon
  /** Stands in place of the icon, such as the dot of a project. */
  glyph?: ReactNode
  count: number
  /** What the count means, for a screen reader: «открытых». */
  countLabel: string
  /** The item is the one on screen. */
  selected?: boolean
  /** Whether the items it holds are shown, for an item that only holds others. */
  expanded?: boolean
  /** What went wrong with the item, under its name. */
  problem?: string | null
  /** The menu of a long press, which screen readers open with an action of this name. */
  menu?: { label: string; open: boolean; show: () => void }
  /** A control at the end of the item, such as «Восстановить». */
  end?: ReactNode
  onPress: () => void
  testID?: string
  /** The pressable view, for a menu that opens at the item. */
  ref?: Ref<HostInstance>
}) {
  const colors = useColors()
  const color = selected ? colors.primary : colors['muted-foreground']
  const name = count > 0 ? `${label}, ${countLabel}: ${count}` : label
  const item = (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={problem === null ? name : name + ', ' + problem}
      accessibilityState={expanded === undefined ? { selected } : { expanded }}
      {...(menu && {
        accessibilityActions: [{ name: 'menu', label: menu.label }],
        onAccessibilityAction: menu.show,
        onLongPress: menu.show,
      })}
      testID={testID}
      onPress={onPress}
      hitSlop={{ top: (touchTarget - itemHeight) / 2, bottom: (touchTarget - itemHeight) / 2 }}
      style={({ pressed }) => ({
        flex: end ? 1 : undefined,
        minHeight: itemHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        paddingVertical: spacing['space-1'],
        paddingLeft: spacing['space-3'],
        paddingRight: spacing['space-2'],
        borderRadius: 12,
        backgroundColor: selected
          ? colors.active
          : menu?.open
            ? colors.secondary
            : pressed
              ? colors.accent
              : 'transparent',
      })}
    >
      {Icon && (
        <Turned by={expanded ? 90 : 0}>
          <Icon size={15} color={color} />
        </Turned>
      )}
      {glyph}
      <View style={{ flex: 1 }}>
        <Text
          // The name of a project may be long; a screen reader reads all of it.
          numberOfLines={2}
          style={{ color, fontSize: typography.label.size, fontWeight: '500' }}
        >
          {label}
        </Text>
        {problem !== null && (
          <Text style={{ color: colors.destructive, fontSize: typography.caption.size }}>
            {problem}
          </Text>
        )}
      </View>
      {count > 0 && (
        <Text style={{ color, fontSize: 12, fontWeight: '500', fontVariant: ['tabular-nums'] }}>
          {count}
        </Text>
      )}
    </Pressable>
  )
  if (!end) return item
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 12,
        backgroundColor: selected ? colors.active : 'transparent',
      }}
    >
      {item}
      {end}
    </View>
  )
}
