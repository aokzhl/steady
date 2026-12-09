import { useState } from 'react'
import { Platform } from 'react-native'
import DateTimePicker from '@expo/ui/community/datetime-picker'
import { Action } from './action'
import { useColors } from './theme'

export function formatTime(date: Date) {
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

export function TimeField({ value, onChange }: { value: Date; onChange: (time: Date) => void }) {
  const [open, setOpen] = useState(false)
  const colors = useColors()
  return (
    <>
      <Action
        label={'Выбрать время · ' + formatTime(value)}
        variant="outlined"
        onPress={() => setOpen(!open)}
      />
      {open && (
        <DateTimePicker
          testID="time-picker"
          value={value}
          mode="time"
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          presentation="dialog"
          is24Hour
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
