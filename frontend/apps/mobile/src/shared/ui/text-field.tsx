import { useState } from 'react'
import { Text, TextInput, View, type TextInputProps } from 'react-native'
import { spacing, touchTarget, typography, useColors } from './theme'

/** The ring around a focused field, as the mockups draw `--ring` around an input. */
const ringWidth = 3

export function TextField({
  label,
  error,
  style,
  onFocus,
  onBlur,
  ...props
}: TextInputProps & { label: string; error?: string | undefined }) {
  const colors = useColors()
  const [focused, setFocused] = useState(false)
  return (
    <View style={{ gap: spacing['space-2'] }}>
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
      <View
        style={{
          margin: -ringWidth,
          borderWidth: ringWidth,
          borderRadius: 12 + ringWidth,
          borderColor: focused && !error ? colors.ring + '59' : 'transparent',
        }}
      >
        <TextInput
          placeholderTextColor={colors['muted-foreground']}
          {...props}
          onFocus={(event) => {
            setFocused(true)
            onFocus?.(event)
          }}
          onBlur={(event) => {
            setFocused(false)
            onBlur?.(event)
          }}
          accessibilityLabel={label}
          accessibilityHint={error}
          style={[
            {
              minHeight: touchTarget + spacing['space-1'],
              color: colors.foreground,
              backgroundColor: colors.card,
              borderColor: error ? colors.destructive : focused ? colors.ring : colors.input,
              borderWidth: 1,
              borderRadius: 12,
              paddingHorizontal: spacing['space-3'],
              paddingVertical: spacing['space-2'],
              fontSize: 16,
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
      ) : null}
    </View>
  )
}
