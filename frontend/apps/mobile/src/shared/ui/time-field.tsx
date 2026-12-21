import { useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import DateTimePicker from '@expo/ui/community/datetime-picker'
import { spacing, touchTarget, typography, useColors, useColorTheme } from './theme'

/**
 * A time of day in a form. iOS shows the wheel in place; Android shows a row with the value that
 * opens the Material clock. Both use 24 hours; `valueText` is the value as the row shows it.
 */
export function TimeField({
  label,
  value,
  valueText,
  onChange,
}: {
  label: string
  value: Date
  valueText: string
  onChange: (time: Date) => void
}) {
  const [open, setOpen] = useState(false)
  const colors = useColors()
  const theme = useColorTheme()
  if (Platform.OS === 'ios')
    return (
      <View style={{ gap: spacing['space-1'] }}>
        <Text
          style={{
            color: colors['muted-foreground'],
            fontSize: typography.label.size,
            fontWeight: '600',
          }}
        >
          {label}
        </Text>
        <DateTimePicker
          testID="time-picker"
          value={value}
          mode="time"
          display="spinner"
          locale="ru_RU"
          themeVariant={theme}
          accentColor={colors.primary}
          onValueChange={(_, time) => onChange(time)}
        />
      </View>
    )
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${valueText}`}
        testID="time-field"
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          minHeight: touchTarget + spacing['space-1'],
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing['space-3'],
          paddingHorizontal: spacing['space-4'],
          borderRadius: 12,
          backgroundColor: pressed ? colors.accent : colors.secondary,
        })}
      >
        <Text style={{ color: colors.foreground, fontSize: typography.body.size + 1 }}>
          {label}
        </Text>
        <Text
          style={{
            color: colors.primary,
            fontSize: typography.body.size + 1,
            fontWeight: '600',
            fontVariant: ['tabular-nums'],
          }}
        >
          {valueText}
        </Text>
      </Pressable>
      {open && (
        <DateTimePicker
          testID="time-picker"
          value={value}
          mode="time"
          is24Hour
          presentation="dialog"
          themeVariant={theme}
          accentColor={colors.primary}
          positiveButton={{ label: 'ОК' }}
          negativeButton={{ label: 'Отмена' }}
          onDismiss={() => setOpen(false)}
          onValueChange={(_, time) => {
            setOpen(false)
            onChange(time)
          }}
        />
      )}
    </>
  )
}
