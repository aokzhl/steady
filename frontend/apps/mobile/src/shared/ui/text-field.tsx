import { Text, TextInput, View, type TextInputProps } from 'react-native'
import { spacing, touchTarget, typography, useColors } from './theme'

export function TextField({
  label,
  error,
  style,
  ...props
}: TextInputProps & { label: string; error?: string | undefined }) {
  const colors = useColors()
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
      <TextInput
        placeholderTextColor={colors['muted-foreground']}
        {...props}
        accessibilityLabel={label}
        accessibilityHint={error}
        style={[
          {
            minHeight: touchTarget + spacing['space-1'],
            color: colors.foreground,
            backgroundColor: colors.card,
            borderColor: error ? colors.destructive : colors.input,
            borderWidth: 1,
            borderRadius: 12,
            paddingHorizontal: spacing['space-3'],
            paddingVertical: spacing['space-2'],
            fontSize: 16,
          },
          style,
        ]}
      />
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
