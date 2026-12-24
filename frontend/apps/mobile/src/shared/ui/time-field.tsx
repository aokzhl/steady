import DateTimePicker from '@expo/ui/community/datetime-picker'
import Clock from 'lucide-react-native/icons/clock'
import { useState, type ReactNode } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { OwnMoves } from './own-moves'
import { controlHeight, dimensions, spacing, touchSlop, useColors, useColorTheme } from './theme'

/**
 * A time of day in a form, drawn as a field with its value and a clock. iOS shows the wheel under
 * the field while it is open; Android opens the Material clock. Both use 24 hours; `valueText` is
 * the value as the field shows it. Without a value they start at `initial`, which iOS takes at
 * once and Android with «ОК».
 */
export function TimeField({
  label,
  value,
  initial,
  valueText,
  beside,
  onChange,
}: {
  label: string
  value: Date | null
  initial: Date
  valueText: string
  /** What stands beside the field, over the wheel. */
  beside?: ReactNode
  onChange: (time: Date) => void
}) {
  const [open, setOpen] = useState(false)
  const colors = useColors()
  const theme = useColorTheme()
  const wheel = Platform.OS === 'ios'
  function press() {
    if (wheel && !open && value === null) onChange(initial)
    setOpen(!open)
  }
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing['space-2'] }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${valueText}`}
          accessibilityState={wheel ? { expanded: open } : undefined}
          testID="time-field"
          onPress={press}
          hitSlop={touchSlop}
          style={({ pressed }) => ({
            flex: 1,
            minHeight: controlHeight,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing['space-2'],
            paddingHorizontal: spacing['space-3'],
            borderWidth: 1,
            borderRadius: 10,
            borderColor: wheel && open ? colors.ring : colors.input,
            backgroundColor: pressed ? colors.accent : colors.card,
          })}
        >
          <Text
            style={{
              flexShrink: 1,
              color: value === null ? colors['muted-foreground'] : colors.foreground,
              fontSize: 16,
              fontVariant: ['tabular-nums'],
            }}
          >
            {valueText}
          </Text>
          <Clock size={dimensions['icon-small']} color={colors.foreground} />
        </Pressable>
        {beside}
      </View>
      {open && wheel && (
        <OwnMoves>
          <DateTimePicker
            testID="time-picker"
            value={value ?? initial}
            mode="time"
            display="spinner"
            locale="ru_RU"
            themeVariant={theme}
            accentColor={colors.primary}
            onValueChange={(_, time) => onChange(time)}
          />
        </OwnMoves>
      )}
      {open && !wheel && (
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
    </View>
  )
}
