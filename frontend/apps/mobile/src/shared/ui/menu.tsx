import type { LucideIcon } from 'lucide-react-native'
import Check from 'lucide-react-native/icons/check'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import Ellipsis from 'lucide-react-native/icons/ellipsis'
import {
  useCallback,
  useEffect,
  useState,
  type PropsWithChildren,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import {
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type HostInstance,
} from 'react-native'
import { KeyboardEvents } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKeyboardHeight } from '@/shared/lib/keyboard-shown'
import { Pop } from './pop'
import {
  controlHeight,
  dimensions,
  spacing,
  touchSlop,
  touchTarget,
  typography,
  useColors,
} from './theme'
import { Window } from './window'

export type Rect = { x: number; y: number; width: number; height: number }

/** Whether the menu of `trigger` is open, and where the trigger sits in the window. */
export function useMenuAnchor(trigger: RefObject<HostInstance | null>) {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<Rect | null>(null)
  const measure = useCallback(
    () =>
      trigger.current?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height })),
    [trigger],
  )
  useEffect(() => {
    if (!open) return
    // The trigger went down with the sheet that stood on the keyboard.
    const hidden = KeyboardEvents.addListener('keyboardDidHide', measure)
    return () => hidden.remove()
  }, [open, measure])
  return {
    open,
    anchor,
    show() {
      setAnchor(null)
      setOpen(true)
      measure()
    },
    close: () => setOpen(false),
  }
}

const gap = 4

/** Items beside the menu they belong to, such as the colours of «Цвет». */
type Submenu = {
  /** Where its item sits in the window; null until it is measured. */
  anchor: Rect | null
  label: string
  width?: number
  children: ReactNode
}

/** The menu text grows with the system one, up to a size at which its longest word still fits. */
const maxTextScale = 2.2

/** The panel of a menu, `beside` its anchor to the left, or under or above it. */
function Panel({
  anchor,
  beside = false,
  label,
  width,
  onClose,
  children,
}: PropsWithChildren<{
  anchor: Rect | null
  beside?: boolean
  label: string
  width: number
  onClose: () => void
}>) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const window = useWindowDimensions()
  const [height, setHeight] = useState<number | null>(null)
  const margin = spacing['space-2']
  const scale = Math.min(Math.max(1, window.fontScale), maxTextScale)
  const menuWidth = Math.min(width * scale, window.width - 2 * margin)
  // The end of the trigger, unless the menu would leave the screen on the left.
  const end = anchor && (beside ? anchor.x + spacing['space-1'] : anchor.x + anchor.width)
  const left =
    end === null
      ? margin
      : Math.min(Math.max(margin, end - menuWidth), window.width - margin - menuWidth)
  const below = anchor
    ? anchor.y + (beside ? -spacing['space-1'] : anchor.height + gap)
    : insets.top + spacing['space-8']
  // The keyboard may stay open under the finger, and nothing shows behind it.
  const bottom = window.height - Math.max(insets.bottom, useKeyboardHeight())
  const top =
    height === null || anchor === null || below + height <= bottom
      ? below
      : Math.max(insets.top, beside ? bottom - height : anchor.y - gap - height)
  const isAbove = anchor !== null && top < anchor.y && !beside
  return (
    <Pop
      ready={anchor !== null && height !== null}
      origin={{
        x: beside ? menuWidth : (end ?? menuWidth) - left,
        y: isAbove ? (height ?? 0) : 0,
      }}
      accessibilityRole="menu"
      accessibilityLabel={label}
      onAccessibilityEscape={onClose}
      onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
      style={{
        position: 'absolute',
        top,
        left,
        width: menuWidth,
        maxHeight: bottom - insets.top,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 10,
        backgroundColor: colors.popover,
        shadowColor: colors['shadow-color'],
        shadowOpacity: 0.18,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        elevation: 6,
      }}
    >
      <ScrollView
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: spacing['space-1'] }}
      >
        {children}
      </ScrollView>
    </Pop>
  )
}

/**
 * A small menu that opens at its trigger, its end aligned with the trigger's end as far as the
 * screen allows: below it, or above it when the screen has no room left. A tap outside or the system
 * back closes it. The close target stays a button for screen readers, beside the menu's items. Items
 * higher than the screen, as with the largest font, scroll. `submenu` opens over its start.
 */
export function Menu({
  anchor,
  label,
  width = 224,
  submenu = null,
  onClose,
  children,
}: PropsWithChildren<{
  anchor: Rect | null
  label: string
  width?: number
  submenu?: Submenu | null
  onClose: () => void
}>) {
  return (
    <Window onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Закрыть меню"
        onPress={onClose}
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <Panel anchor={anchor} label={label} width={width} onClose={onClose}>
        {children}
      </Panel>
      {submenu && (
        <Panel
          beside
          anchor={submenu.anchor}
          label={submenu.label}
          width={submenu.width ?? 176}
          onClose={onClose}
        >
          {submenu.children}
        </Panel>
      )}
    </Window>
  )
}

/** «⋯» at the end of a heading, which opens the menu of what the heading names. */
export function MenuButton({
  label,
  onPress,
  testID,
  ref,
}: {
  label: string
  onPress: () => void
  testID?: string
  ref: Ref<HostInstance>
}) {
  const colors = useColors()
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      hitSlop={touchSlop}
      style={({ pressed }) => ({
        width: controlHeight,
        height: controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 13,
        backgroundColor: pressed ? colors.accent : colors.card,
      })}
    >
      <Ellipsis size={dimensions['icon-small']} color={colors.foreground} />
    </Pressable>
  )
}

/**
 * A command of a menu, a `destructive` one in red; one that opens a submenu tells it with
 * `expanded`.
 */
export function MenuAction({
  label,
  icon: Icon,
  destructive = false,
  expanded,
  testID,
  onPress,
  ref,
}: {
  label: string
  icon: LucideIcon
  destructive?: boolean
  expanded?: boolean
  testID?: string
  onPress: () => void
  /** The pressable view, to open a submenu beside it. */
  ref?: Ref<HostInstance>
}) {
  const colors = useColors()
  return (
    <Pressable
      ref={ref}
      accessibilityRole="menuitem"
      accessibilityLabel={label}
      {...(expanded === undefined ? {} : { accessibilityState: { expanded } })}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-2'],
        borderRadius: 7,
        backgroundColor: pressed || expanded ? colors.accent : 'transparent',
      })}
    >
      <Icon
        size={dimensions['icon-small']}
        color={destructive ? colors.destructive : colors['muted-foreground']}
      />
      <Text
        maxFontSizeMultiplier={maxTextScale}
        style={{
          flex: 1,
          color: destructive ? colors.destructive : colors['popover-foreground'],
          fontSize: typography.body.size + 1,
          lineHeight: typography.body.lineHeight,
        }}
      >
        {label}
      </Text>
      {expanded !== undefined && (
        <ChevronRight size={dimensions['icon-small']} color={colors['muted-foreground']} />
      )}
    </Pressable>
  )
}

/** A menu item that is not available: dimmed, or not yet, with a caption that says when. */
export function MenuItem({
  label,
  caption,
  icon: Icon,
}: {
  label: string
  caption?: string
  icon: LucideIcon
}) {
  const colors = useColors()
  return (
    <View
      accessible
      accessibilityRole="menuitem"
      accessibilityLabel={caption ? `${label}, ${caption.toLowerCase()}` : label}
      accessibilityState={{ disabled: true }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        minHeight: caption ? undefined : touchTarget,
        paddingHorizontal: spacing['space-2'],
        paddingVertical: 6,
        opacity: caption ? 1 : 0.5,
      }}
    >
      <Icon size={dimensions['icon-small']} color={colors['muted-foreground']} />
      <View style={{ flex: 1 }}>
        <Text
          maxFontSizeMultiplier={maxTextScale}
          style={{
            color: colors['popover-foreground'],
            fontSize: typography.body.size + 1,
            lineHeight: typography.body.lineHeight,
          }}
        >
          {label}
        </Text>
        {caption && (
          <Text
            maxFontSizeMultiplier={maxTextScale}
            style={{
              color: colors['muted-foreground'],
              fontSize: typography.caption.size,
              lineHeight: typography.caption.lineHeight,
            }}
          >
            {caption}
          </Text>
        )}
      </View>
    </View>
  )
}

/**
 * One of the values a menu chooses from; a dot before it marks the current one, or, with `ticked`,
 * a tick after it.
 */
export function MenuChoice({
  label,
  icon,
  selected,
  ticked = false,
  onPress,
}: {
  label: string
  icon: ReactNode
  selected: boolean
  ticked?: boolean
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
        paddingLeft: spacing[ticked ? 'space-2' : 'space-3'],
        paddingRight: spacing[ticked ? 'space-2' : 'space-1'],
        borderRadius: 7,
        backgroundColor: pressed ? colors.accent : 'transparent',
      })}
    >
      {!ticked && (
        <View
          style={{
            width: 8,
            height: 8,
            marginRight: spacing['space-1'],
            borderRadius: 4,
            backgroundColor: selected ? colors['popover-foreground'] : 'transparent',
          }}
        />
      )}
      {icon}
      <Text
        // The name of a project may be long; a screen reader reads all of it.
        numberOfLines={2}
        maxFontSizeMultiplier={maxTextScale}
        style={{
          flex: 1,
          color: colors['popover-foreground'],
          fontSize: typography.body.size + 1,
          lineHeight: typography.body.lineHeight,
        }}
      >
        {label}
      </Text>
      {ticked && selected && (
        <Check size={dimensions['icon-small']} color={colors['muted-foreground']} />
      )}
    </Pressable>
  )
}

/** An item of a menu that is on or off, a tick before it when it is on. */
export function MenuCheck({
  label,
  checked,
  testID,
  onPress,
}: {
  label: string
  checked: boolean
  testID?: string
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-2'],
        borderRadius: 7,
        backgroundColor: pressed ? colors.accent : 'transparent',
      })}
    >
      <View style={{ width: dimensions['icon-small'] }}>
        {checked && <Check size={dimensions['icon-small']} color={colors['popover-foreground']} />}
      </View>
      <Text
        maxFontSizeMultiplier={maxTextScale}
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

/** What a menu tells about its items, over them; a `strong` part stands out. */
export function MenuNote({ children, strong }: { children: string; strong: string }) {
  const colors = useColors()
  return (
    <Text
      maxFontSizeMultiplier={maxTextScale}
      style={{
        paddingTop: 6,
        paddingBottom: 7,
        paddingHorizontal: spacing['space-2'],
        color: colors['muted-foreground'],
        fontSize: typography.caption.size,
        lineHeight: typography.caption.lineHeight,
      }}
    >
      {children}
      <Text style={{ color: colors['popover-foreground'], fontWeight: '600' }}>{strong}</Text>
    </Text>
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
