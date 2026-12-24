import { useEffect, useState, type Ref } from 'react'
import { Platform, Text, View, type TextInputInstance, type TextInputProps } from 'react-native'
import { announce } from '@/shared/lib/announcement'
import { Input } from './input'
import { spacing, touchTarget, typography, useColors } from './theme'

/** The ring around a focused field, as the mockups draw `--ring` around an input. */
const ringWidth = 3

/**
 * The return key `key` of a field. React Native on iOS reuses the native view of a closed field
 * and loses the key if the number of its lines changes, unless the key is set once more later.
 */
export function returnKey(key: TextInputProps['returnKeyType'], focused: boolean) {
  return Platform.OS === 'ios' && !focused ? 'default' : (key ?? 'default')
}

export function TextField({
  label,
  labelHidden = false,
  borderless = false,
  hint,
  error,
  returnKeyType,
  style,
  onFocus,
  onBlur,
  ...props
}: TextInputProps & {
  label: string
  /** Only a screen reader tells the label, for a field that is clear from what is around it. */
  labelHidden?: boolean
  /** Draws no border until the field is used, for one that stands as the last line of a list. */
  borderless?: boolean
  /** What the value has to be, under the field; an error takes its place. */
  hint?: string
  error?: string | undefined
  ref?: Ref<TextInputInstance>
}) {
  const colors = useColors()
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    // VoiceOver knows no live regions, which tell the error on Android.
    if (error && Platform.OS === 'ios') announce(error)
  }, [error])
  return (
    <View style={{ gap: spacing['space-2'] }}>
      {!labelHidden && (
        <Text
          style={{
            color: colors.foreground,
            fontSize: typography.label.size,
            lineHeight: typography.label.lineHeight,
            fontWeight: '600',
          }}
        >
          {label}
        </Text>
      )}
      <View
        style={{
          margin: -ringWidth,
          borderWidth: ringWidth,
          borderRadius: 12 + ringWidth,
          borderColor: focused && !error ? colors.ring + '59' : 'transparent',
        }}
      >
        <Input
          placeholderTextColor={colors['muted-foreground']}
          {...props}
          returnKeyType={returnKey(returnKeyType, focused)}
          onFocus={(event) => {
            setFocused(true)
            onFocus?.(event)
          }}
          onBlur={(event) => {
            setFocused(false)
            onBlur?.(event)
          }}
          accessibilityLabel={label}
          accessibilityHint={error ?? hint}
          style={[
            {
              minHeight: touchTarget + spacing['space-1'],
              color: colors.foreground,
              backgroundColor: colors.card,
              borderColor: error
                ? colors.destructive
                : focused
                  ? colors.ring
                  : borderless
                    ? 'transparent'
                    : colors.input,
              borderWidth: 1,
              borderRadius: 12,
              paddingHorizontal: spacing['space-3'],
              paddingVertical: spacing['space-2'],
              fontSize: 16,
              // On iOS it would stay from the title in the task details, see `returnKey`.
              letterSpacing: 0,
            },
            style,
          ]}
        />
      </View>
      {error ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={{ color: colors.destructive, fontSize: typography.label.size }}
        >
          {error}
        </Text>
      ) : hint ? (
        <Text
          // The field itself tells it.
          accessible={false}
          importantForAccessibility="no"
          style={{
            color: colors['muted-foreground'],
            fontSize: typography.label.size - 1,
            lineHeight: typography.label.lineHeight - 2,
          }}
        >
          {hint}
        </Text>
      ) : null}
    </View>
  )
}
