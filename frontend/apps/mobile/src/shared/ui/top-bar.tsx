import Activity from 'lucide-react-native/icons/activity'
import type { LucideIcon } from 'lucide-react-native'
import ArrowLeft from 'lucide-react-native/icons/arrow-left'
import type { ReactNode } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { IconButton } from './icon-button'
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

/**
 * The top bar of the main screen: the given menu button, the Steady logo and, on the right, the
 * given action. The logo is centred on iOS and follows the menu on Android, as the mockups place
 * it.
 */
export function TopBar({ menu, action }: { menu?: ReactNode; action?: ReactNode }) {
  return (
    <Bar>
      <View
        style={{
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing['space-2'],
          paddingLeft: android ? spacing['space-2'] : 0,
        }}
      >
        {menu}
        {android && <Brand />}
      </View>
      {!android && <Brand />}
      <View style={{ flex: 1, alignItems: 'flex-end' }}>{action}</View>
    </Bar>
  )
}

/** The top bar of a sub-page: «←» and the page title. */
export function PageBar({ title, onBack }: { title: string; onBack: () => void }) {
  const colors = useColors()
  return (
    <Bar>
      <IconButton label="Назад" icon={ArrowLeft} onPress={onBack} testID="page-back" />
      <Text
        accessibilityRole="header"
        maxFontSizeMultiplier={1.6}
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
    <Pressable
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
    </Pressable>
  )
}

/** A labelled button of the top bar, bordered on iOS and flat on Android. */
export function BarAction({
  label,
  onPress,
  testID,
}: {
  label: string
  onPress: () => void
  testID?: string
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touchTarget,
        minWidth: touchTarget,
        paddingHorizontal: spacing['space-4'],
        justifyContent: 'center',
        borderRadius: android ? touchTarget / 2 : 15,
        borderWidth: android ? 0 : 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.accent : android ? 'transparent' : colors.card,
      })}
    >
      <Text
        maxFontSizeMultiplier={1.6}
        style={{ color: colors.primary, fontSize: typography.body.size + 1, fontWeight: '600' }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
