import Activity from 'lucide-react-native/icons/activity'
import type { LucideIcon } from 'lucide-react-native'
import ArrowLeft from 'lucide-react-native/icons/arrow-left'
import type { ReactNode } from 'react'
import { Platform, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Swap } from './appear'
import { IconButton } from './icon-button'
import { Press } from './press'
import { spacing, touchTarget, typography, useColors } from './theme'

const android = Platform.OS === 'android'

/** The bar under the status bar: on iOS it blends with the screen, on Android it is a surface. */
function Bar({ children }: { children: ReactNode }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={{
        paddingTop: insets.top + spacing['space-2'],
        paddingBottom: spacing['space-2'],
        paddingLeft: Math.max(insets.left, android ? spacing['space-2'] : spacing['space-4']),
        paddingRight: Math.max(insets.right, android ? spacing['space-2'] : spacing['space-4']),
        backgroundColor: android ? colors.card : colors.background,
        borderBottomWidth: android ? 1 : 0,
        borderBottomColor: colors.border,
      }}
    >
      <View style={{ minHeight: touchTarget, flexDirection: 'row', alignItems: 'center' }}>
        {children}
      </View>
    </View>
  )
}

function Brand() {
  const colors = useColors()
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel="Steady"
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing['space-2'] }}
    >
      {!android && (
        <View
          style={{
            width: 29,
            height: 29,
            borderRadius: 9,
            backgroundColor: colors.accent,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Activity size={17} color={colors.primary} />
        </View>
      )}
      <Text
        maxFontSizeMultiplier={1.4}
        style={{
          color: colors.foreground,
          fontSize: android ? typography.heading.size : 16,
          fontWeight: android ? '600' : '700',
          letterSpacing: -0.4,
        }}
      >
        Steady
      </Text>
    </View>
  )
}

/** The room of the menu button and of the two buttons at the end; what is between them gets the rest. */
const startRoom = touchTarget + (android ? spacing['space-2'] : 0)
const endRoom = 2 * touchTarget + (android ? 0 : spacing['space-2'])

/**
 * The top bar of the main screen: the given menu button, the Steady logo and, on the right, the
 * given action. The logo is centred on iOS and follows the menu on Android, as the mockups place
 * it. `centre` takes its place on both, in the middle of the bar as far as the buttons leave it.
 */
export function TopBar({
  menu,
  action,
  centre = null,
}: {
  menu?: ReactNode
  action?: ReactNode
  /** Another `id` is another thing in its place. */
  centre?: { id: string; content: ReactNode } | null
}) {
  // As wide as the end, so that the middle is in the middle; a phone 320 pt wide has no room for it.
  const even = useWindowDimensions().width >= 360
  return (
    <Bar>
      <View
        style={{
          flex: 1,
          minWidth: centre !== null && even ? endRoom : startRoom,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing['space-2'],
          paddingLeft: android ? spacing['space-2'] : 0,
        }}
      >
        {menu}
        {android && (
          <Swap id={centre === null ? 'brand' : null}>{centre === null && <Brand />}</Swap>
        )}
      </View>
      <Swap id={centre ? centre.id : android ? null : 'brand'}>
        {centre ? centre.content : !android && <Brand />}
      </Swap>
      <View
        style={{
          flex: 1,
          minWidth: endRoom,
          flexDirection: 'row',
          justifyContent: 'flex-end',
          gap: android ? 0 : spacing['space-2'],
        }}
      >
        {action}
      </View>
    </Bar>
  )
}

/** The top bar of a sub-page: «←» and the page title. */
export function PageBar({
  title,
  disabled = false,
  onBack,
}: {
  title: string
  /** The page cannot be left now. */
  disabled?: boolean
  onBack: () => void
}) {
  const colors = useColors()
  // «Восстановление» in letters any larger would break inside the word on an iPhone 320 pt wide.
  const narrow = useWindowDimensions().width < 360
  return (
    <Bar>
      <IconButton
        label="Назад"
        icon={ArrowLeft}
        onPress={onBack}
        disabled={disabled}
        testID="page-back"
      />
      <Text
        accessibilityRole="header"
        maxFontSizeMultiplier={narrow ? 1.25 : 1.6}
        style={{
          flex: 1,
          marginLeft: spacing['space-2'],
          marginRight: android ? 0 : touchTarget,
          textAlign: android ? 'left' : 'center',
          color: colors.foreground,
          fontSize: 18,
          fontWeight: '700',
          letterSpacing: -0.4,
        }}
      >
        {title}
      </Text>
    </Bar>
  )
}

/** An icon button of the top bar, bordered on iOS and flat on Android. */
export function BarIcon({
  label,
  icon: Icon,
  onPress,
  testID,
}: {
  label: string
  icon: LucideIcon
  onPress: () => void
  testID?: string
}) {
  const colors = useColors()
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        width: touchTarget,
        height: touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: android ? touchTarget / 2 : 15,
        borderWidth: android ? 0 : 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.accent : android ? 'transparent' : colors.card,
      })}
    >
      <Icon size={android ? 21 : 19} color={colors.foreground} />
    </Press>
  )
}
