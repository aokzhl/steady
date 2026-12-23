import type { LucideIcon } from 'lucide-react-native'
import { Platform, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKeyboardShown } from '@/shared/lib/keyboard-shown'
import { dimensions, useColors, useColorTheme } from './theme'

const android = Platform.OS === 'android'

/** How high the mockups draw a button, and the room around the buttons. */
const buttonHeight = 50
const padding = 6
const border = android ? 1 : 2
/** How far the bar floats from the edges of an iPhone; the home indicator stays under it. */
const floatingMargin = 15
const homeIndicator = 14

/** Where the bar ends: on iPhone it floats over the content, on Android it reaches the edge. */
function useBottomEdge() {
  const { bottom } = useSafeAreaInsets()
  return android ? bottom : Math.max(bottom - homeIndicator, floatingMargin)
}

/** How high the bar stands over the bottom of the screen, for the content to scroll clear of it. */
export const useBottomNavHeight = () => buttonHeight + 2 * padding + border + useBottomEdge()

/** One place of the bar, shown by its icon alone; its name is for assistive technologies. */
export type BottomNavItem<Key extends string> = { key: Key; label: string; icon: LucideIcon }

/**
 * The bar at the bottom of the screen with its main places, the `current` one filled. It leaves the
 * room to the keyboard, which on iPhone covers it by itself.
 */
export function BottomNav<Key extends string>({
  label,
  items,
  current,
  onChange,
}: {
  /** The name of the bar for assistive technologies. */
  label: string
  items: readonly BottomNavItem<Key>[]
  /** Null while it is not known yet. */
  current: Key | null
  onChange: (key: Key) => void
}) {
  const colors = useColors()
  const theme = useColorTheme()
  const insets = useSafeAreaInsets()
  const edge = useBottomEdge()
  const typing = useKeyboardShown()
  if (android && typing) return null
  const shadow = colors['shadow-color']
  return (
    <View
      accessibilityLabel={label}
      testID="bottom-nav"
      style={[
        {
          position: 'absolute',
          flexDirection: 'row',
          gap: 4,
          paddingVertical: padding,
          backgroundColor: colors.card,
        },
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
      {items.map(({ key, label: name, icon: Icon }) => {
        const chosen = key === current
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={name}
            accessibilityState={{ selected: chosen }}
            // The largest text of iOS shows the name of a bar button under the finger instead.
            accessibilityShowsLargeContentViewer
            accessibilityLargeContentTitle={name}
            testID={'nav-' + key}
            onPress={() => onChange(key)}
            style={{ flex: 1, height: buttonHeight, alignItems: 'center' }}
          >
            {({ pressed }) => (
              <View
                // Android loses the corners of a background that only changes its colour.
                key={String(chosen)}
                style={{
                  height: android ? buttonHeight - 14 : buttonHeight,
                  width: android ? 64 : '100%',
                  marginVertical: android ? 7 : 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 26,
                  backgroundColor: chosen ? colors.active : pressed ? colors.accent : 'transparent',
                }}
              >
                <Icon
                  size={dimensions['icon-navigation']}
                  color={
                    chosen
                      ? colors.primary
                      : colors[android ? 'muted-foreground' : 'secondary-foreground']
                  }
                />
              </View>
            )}
          </Pressable>
        )
      })}
    </View>
  )
}
