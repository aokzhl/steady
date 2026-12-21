import { useState } from 'react'
import { Platform } from 'react-native'
import DateTimePicker from '@expo/ui/community/datetime-picker'
import { formatPlannedTime, minutesOfDay } from '@steady/task-sync/task-row'
import { Action } from './action'
import { useColors } from './theme'

/** A time of day as the interface shows it: 24-hour whatever the device locale. */
export function formatTime(date: Date) {
  return formatPlannedTime(minutesOfDay(date))
}

export function TimeField({ value, onChange }: { value: Date; onChange: (time: Date) => void }) {
  const [open, setOpen] = useState(false)
  const colors = useColors()
  return (
    <>
      <Action
        label={'Выбрать время · ' + formatTime(value)}
        variant="outlined"
        onPress={() => setOpen((visible) => !visible)}
      />
      {open && (
        <DateTimePicker
          testID="time-picker"
          value={value}
          mode="time"
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          presentation="dialog"
          accentColor={colors.primary}
          onDismiss={() => setOpen(false)}
          onValueChange={(_, time) => {
            onChange(time)
            if (Platform.OS === 'android') setOpen(false)
          }}
        />
      )}
    </>
  )
}
