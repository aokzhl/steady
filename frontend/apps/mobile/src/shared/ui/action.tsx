import type { LucideProps } from 'lucide-react-native'
import type { ComponentType, Ref } from 'react'
import { Text, View, type HostInstance } from 'react-native'
import { Press } from './press'
import {
  controlHeight,
  dimensions,
  largestValue,
  spacing,
  touchSlop,
  touchTarget,
  typography,
  useColors,
  useColorTheme,
} from './theme'

export type ActionProps = {
  label: string
  /** The accessible name when it should say more than the visible label. */
  accessibilityLabel?: string
  /** What a screen reader adds, such as why the button does not work yet. */
  accessibilityHint?: string | undefined
  onPress: () => void
  /**
   * filled: the main action; danger: the same, for one that deletes; secondary: a quiet surface; outline: the
   * other choice beside a main action, in a border; text: no surface; quiet: small and muted, for an action the
   * user seldom needs; link: a line of the text it stands under.
   */
  variant?: 'filled' | 'danger' | 'secondary' | 'outline' | 'text' | 'quiet' | 'link'
  icon?: ComponentType<LucideProps>
  trailingIcon?: ComponentType<LucideProps>
  testID?: string
  disabled?: boolean
  /** Centres the button in a row with controls of another height. */
  centered?: boolean
  /** Less room around the label, in a row crowded with buttons. */
  room?: 'normal' | 'narrow' | 'least'
  /** Round ends, as the buttons of the session panel are drawn. */
  pill?: boolean
  /** Stretches the button across its row instead of hugging its label. */
  wide?: boolean
  /** The pressable view, for a menu that opens beside the button. */
  ref?: Ref<HostInstance>
}

const rooms = { normal: 'space-4', narrow: 'space-2', least: 'space-1' } as const

/**
 * A button of variant A, drawn as high as the mockups draw it with the platform's touch target
 * around it; its label scales with the system text size.
 */
export function Action({
  label,
  accessibilityLabel = label,
  accessibilityHint,
  onPress,
  variant = 'filled',
  icon: Icon,
  trailingIcon: Trailing,
  testID,
  disabled = false,
  centered = false,
  room = 'normal',
  pill = false,
  wide = false,
  ref,
}: ActionProps) {
  const colors = useColors()
  const theme = useColorTheme()
  const surface = {
    filled: { background: colors.primary, foreground: colors['primary-foreground'] },
    danger: { background: colors.destructive, foreground: colors['destructive-foreground'] },
    secondary: { background: colors.secondary, foreground: colors['secondary-foreground'] },
    // The mockups raise it over the screen in both themes.
    outline: {
      background: colors[theme === 'dark' ? 'popover' : 'background'],
      foreground: colors.foreground,
    },
    text: { background: 'transparent', foreground: colors.foreground },
    quiet: { background: 'transparent', foreground: colors['muted-foreground'] },
    link: { background: 'transparent', foreground: colors.primary },
  }[variant]
  const quiet = variant === 'quiet'
  const link = variant === 'link'
  return (
    <Press
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      hitSlop={link ? (touchTarget - typography.body.lineHeight) / 2 : touchSlop}
      style={({ pressed }) => ({
        minHeight: link ? typography.body.lineHeight : controlHeight,
        alignSelf: wide ? 'stretch' : centered ? 'center' : 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: link ? 0 : spacing[quiet ? 'space-1' : rooms[room]],
        paddingVertical: link ? 0 : spacing['space-2'],
        borderRadius: pill ? controlHeight : dimensions['surface-radius'] - 2,
        borderWidth: variant === 'outline' ? 1 : 0,
        borderColor: colors.border,
        backgroundColor: surface.background,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
      })}
    >
      {Icon && <Icon size={dimensions['icon-small']} color={surface.foreground} />}
      <Text
        // Larger than this «Переименовать» would break inside the word.
        maxFontSizeMultiplier={largestValue}
        style={{
          color: surface.foreground,
          fontSize: quiet
            ? typography.caption.size
            : link
              ? typography.body.size
              : typography.body.size + 1,
          lineHeight: typography.body.lineHeight + (link ? 0 : 2),
          fontWeight: quiet || link ? '500' : '600',
          textAlign: link ? 'left' : 'center',
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
      {Trailing && (
        <View style={{ opacity: 0.7 }}>
          <Trailing size={dimensions['icon-small'] - 2} color={surface.foreground} />
        </View>
      )}
    </Press>
  )
}
