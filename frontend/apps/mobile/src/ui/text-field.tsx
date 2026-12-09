import { Text, TextInput, View, type TextInputProps } from 'react-native'
import { spacing, useColors } from './theme'

export function TextField({
  label,
  error,
  style,
  ...props
}: TextInputProps & { label: string; error?: string | undefined }) {
  const colors = useColors()
  return (
    <View style={{ gap: spacing['space-2'] }}>
      <Text style={{ color: colors.foreground }}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        accessibilityHint={error}
        style={[
          {
            color: colors.foreground,
            borderColor: error ? colors.destructive : colors['muted-foreground'],
            borderWidth: 1,
            borderRadius: spacing['space-2'],
            padding: spacing['space-3'],
          },
          style,
        ]}
      />
      {error ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={{ color: colors.destructive }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  )
}
