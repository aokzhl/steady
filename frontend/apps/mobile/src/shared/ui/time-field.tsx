import ChevronDown from 'lucide-react-native/icons/chevron-down'
import Clock from 'lucide-react-native/icons/clock'
import { useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import DateTimePicker from '@expo/ui/community/datetime-picker'
import { dimensions, spacing, touchTarget, typography, useColors, useColorTheme } from './theme'

/** The row of a time field: a clock and its label, the value at the end. */
function TimeRow({
  label,
  valueText,
  chevron,
}: {
  label: string
  valueText: string
  chevron: boolean
}) {
  const colors = useColors()
  return (
    <View
      style={{
        minHeight: touchTarget,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
      }}
    >
      <Clock size={dimensions['icon-small']} color={colors.foreground} />
      <Text
        style={{
          flex: 1,
          color: colors.foreground,
          fontSize: typography.body.size + 2,
          fontWeight: '500',
        }}
      >
        {label}
      </Text>
      <Text
        style={{
          color: colors['muted-foreground'],
          fontSize: typography.label.size,
          fontVariant: ['tabular-nums'],
        }}
      >
        {valueText}
      </Text>
      {chevron && (
        <ChevronDown size={dimensions['icon-small'] - 2} color={colors['muted-foreground']} />
      )}
    </View>
  )
}

/**
 * A time of day in a form, shown as a row with its value. iOS shows the wheel under the row;
 * on Android the row opens the Material clock. Both use 24 hours; `valueText` is the value as
 * the row shows it. Without a value the row only offers one: a tap on iOS starts the wheel at
 * `initial`, and Android's clock opens there.
 */
export function TimeField({
  label,
  value,
  initial,
  valueText,
  disabled = false,
  onChange,
}: {
  label: string
  value: Date | null
  initial: Date
  valueText: string
  /** The field cannot be set yet; the form says why. */
  disabled?: boolean
  onChange: (time: Date) => void
}) {
  const [open, setOpen] = useState(false)
  const colors = useColors()
  const theme = useColorTheme()
  const row = (onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${valueText}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID="time-field"
      onPress={onPress}
      style={({ pressed }) => ({
        borderRadius: 10,
        marginHorizontal: -spacing['space-2'],
        paddingHorizontal: spacing['space-2'],
        backgroundColor: pressed ? colors.accent : 'transparent',
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <TimeRow label={label} valueText={valueText} chevron />
    </Pressable>
  )
  if (Platform.OS === 'ios')
    return value === null ? (
      row(() => onChange(initial))
    ) : (
      <View>
        <TimeRow label={label} valueText={valueText} chevron={false} />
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
      {row(() => setOpen(true))}
      {open && (
        <DateTimePicker
          testID="time-picker"
          value={value ?? initial}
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
