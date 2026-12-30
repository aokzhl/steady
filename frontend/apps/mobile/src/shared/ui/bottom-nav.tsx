import type { LucideIcon } from 'lucide-react-native'
import Ellipsis from 'lucide-react-native/icons/ellipsis'
import { useEffect, useRef, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKeyboardShown } from '@/shared/lib/keyboard-shown'
import { instant, shiftSpring, useReducedMotion } from '@/shared/lib/motion'
import { Fold } from './fold'
import { dimensions, homeIndicator, useColors, useColorTheme } from './theme'
import { useScreenBack } from './window'

const android = Platform.OS === 'android'

/** How high the mockups draw a button, and the room around the buttons. */
const buttonHeight = 50
const padding = 6
const gap = 4
/** How wide Android draws the light under a place, where five of them leave the room. */
const androidLight = 64
const border = android ? 1 : 2
/** How far the bar floats from the edges of an iPhone. */
const floatingMargin = 15

/** Where the bar ends: on iPhone it floats over the content, on Android it reaches the edge. */
function useBottomEdge() {
  const { bottom } = useSafeAreaInsets()
  return android ? bottom : Math.max(bottom - homeIndicator, floatingMargin)
}

/** How high the bar stands over the bottom of the screen, for the content to scroll clear of it. */
export const useBottomNavHeight = () => buttonHeight + 2 * padding + border + useBottomEdge()

/** One place of the bar, shown by its icon alone; its name is for assistive technologies. */
export type BottomNavItem<Key extends string> = { key: Key; label: string; icon: LucideIcon }
/** A button of the bar that opens something over the place and is none itself. */
export type BottomNavAction = BottomNavItem<string> & { onPress: () => void }

/**
 * The bar at the bottom of the screen with its main places, the `current` one filled, and «Ещё», which opens
 * the rest over them until one is chosen, the user taps elsewhere or goes back. `action` stands between them. It
 * leaves the room to the keyboard, which on iPhone covers it by itself.
 */
export function BottomNav<Key extends string>({
  label,
  items,
  action = null,
  more,
  current,
  active,
  onChange,
}: {
  /** The name of the bar for assistive technologies. */
  label: string
  items: readonly BottomNavItem<Key>[]
  action?: BottomNavAction | null
  /** The places «Ещё» opens over the others, with their names. */
  more: readonly BottomNavItem<Key>[]
  /** Null while it is not known yet. */
  current: Key | null
  /** Whether its screen is the one on top: under another one «Ещё» does not stay open. */
  active: boolean
  onChange: (key: Key) => void
}) {
  const colors = useColors()
  const theme = useColorTheme()
  const insets = useSafeAreaInsets()
  const edge = useBottomEdge()
  const typing = useKeyboardShown()
  const [open, setOpen] = useState(false)
  if (open && !active) setOpen(false)
  const [width, setWidth] = useState(0)
  useScreenBack(open, () => setOpen(false))
  function choose(key: Key) {
    setOpen(false)
    onChange(key)
  }
  if (android && typing) return null
  const shadow = colors['shadow-color']
  const inMore = more.some(({ key }) => key === current)
  const own = items.findIndex(({ key }) => key === current)
  /** Where «Ещё» is in the bar. */
  const last = items.length + (action ? 1 : 0)
  /** Where the current place is in it; those of «Ещё» are under that. */
  const at = own >= 0 ? own : inMore ? last : null
  return (
    <>
      {open && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Закрыть «Ещё»"
          testID="close-more"
          onPress={() => setOpen(false)}
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
        />
      )}
      <View
        accessibilityLabel={label}
        testID="bottom-nav"
        style={[
          { position: 'absolute', paddingVertical: padding, backgroundColor: colors.card },
          android
            ? {
                left: 0,
                right: 0,
                bottom: 0,
                paddingLeft: Math.max(insets.left, 12),
                paddingRight: Math.max(insets.right, 12),
                paddingBottom: padding + edge,
                borderTopWidth: 1,
                borderTopColor: colors.border,
                boxShadow: `0 -4px 20px ${shadow}4F`,
              }
            : {
                left: Math.max(insets.left, floatingMargin),
                right: Math.max(insets.right, floatingMargin),
                bottom: edge,
                paddingHorizontal: padding,
                borderWidth: 1,
                borderColor: colors['shell-edge'],
                borderRadius: 33,
                boxShadow: `0 10px 32px ${shadow}${theme === 'dark' ? 'B0' : '45'}`,
              },
        ]}
      >
        <Fold open={open}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, paddingBottom: 5 }}>
            {more.map(({ key, label: name, icon }) => (
              <Place
                key={key}
                name={name}
                icon={icon}
                named
                chosen={key === current}
                testID={'nav-' + key}
                onPress={() => choose(key)}
              />
            ))}
          </View>
        </Fold>
        <View
          onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
          style={{ flexDirection: 'row', gap }}
        >
          <Highlight at={at} of={last + 1} width={width} />
          {items.map(({ key, label: name, icon }) => (
            <Place
              key={key}
              name={name}
              icon={icon}
              chosen={key === current}
              testID={'nav-' + key}
              onPress={() => choose(key)}
            />
          ))}
          {action && (
            <Place
              name={action.label}
              icon={action.icon}
              chosen={false}
              testID={'nav-' + action.key}
              onPress={() => {
                setOpen(false)
                action.onPress()
              }}
            />
          )}
          <Place
            name="Ещё"
            icon={Ellipsis}
            chosen={inMore}
            expanded={open}
            testID="nav-more"
            onPress={() => setOpen(!open)}
          />
        </View>
      </View>
    </>
  )
}

/** The light under the current place, which goes over to the next one. */
function Highlight({ at, of, width }: { at: number | null; of: number; width: number }) {
  const colors = useColors()
  const reduced = useReducedMotion()
  const slot = (width - gap * (of - 1)) / of
  const own = android ? Math.min(androidLight, slot) : slot
  const to = at === null ? 0 : at * (slot + gap) + (slot - own) / 2
  const left = useSharedValue(to)
  const placed = useRef(false)
  useEffect(() => {
    if (width === 0 || at === null) return
    // It comes from another place, and not from where it has never been.
    left.set(placed.current && !reduced && !instant ? withSpring(to, shiftSpring) : to)
    placed.current = true
  }, [to, width, at, reduced, left])
  const shift = useAnimatedStyle(() => ({ transform: [{ translateX: left.get() }] }))
  if (at === null || width === 0) return null
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          top: android ? 7 : 0,
          left: 0,
          width: own,
          height: android ? buttonHeight - 14 : buttonHeight,
          borderRadius: 26,
          backgroundColor: colors.active,
        },
        shift,
      ]}
    />
  )
}

/** One button of the bar; `named` shows its name beside the icon. */
function Place({
  name,
  icon: Icon,
  named = false,
  chosen,
  expanded,
  testID,
  onPress,
}: {
  name: string
  icon: LucideIcon
  named?: boolean
  chosen: boolean
  /** Whether what it opens is shown, for one that is no place itself. */
  expanded?: boolean
  testID: string
  onPress: () => void
}) {
  const colors = useColors()
  const color = chosen
    ? colors.primary
    : colors[android ? 'muted-foreground' : 'secondary-foreground']
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected: chosen, ...(expanded === undefined ? {} : { expanded }) }}
      // The largest text of iOS shows the name of a bar button under the finger instead.
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={name}
      testID={testID}
      onPress={onPress}
      style={{ flex: 1, height: buttonHeight, alignItems: 'center' }}
    >
      {({ pressed }) => (
        <View
          // Android loses the corners of a background that only changes its colour.
          key={String(chosen) + String(expanded)}
          style={{
            height: android ? buttonHeight - 14 : buttonHeight,
            width: android && !named ? androidLight : '100%',
            maxWidth: '100%',
            marginVertical: android ? 7 : 0,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            borderRadius: 26,
            backgroundColor:
              chosen && named
                ? colors.active
                : expanded
                  ? colors.secondary
                  : pressed && named
                    ? // In the bar itself the light goes over at once, and two would shine.
                      colors.accent
                    : 'transparent',
          }}
        >
          <Icon size={dimensions['icon-navigation']} color={color} />
          {named && (
            <Text
              maxFontSizeMultiplier={1.4}
              numberOfLines={1}
              style={{ flexShrink: 1, color, fontSize: 15, fontWeight: '500' }}
            >
              {name}
            </Text>
          )}
        </View>
      )}
    </Pressable>
  )
}
