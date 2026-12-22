import { formatPlannedTime, minutesOfDay } from '@steady/task-sync/task-row'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { Sheet } from '@/shared/ui/sheet'
import {
  controlHeight,
  dimensions,
  spacing,
  touchSlop,
  typography,
  useColors,
} from '@/shared/ui/theme'
import { TimeField } from '@/shared/ui/time-field'

/** A time of day held as minutes since midnight, on today's date, for the time field. */
function timeOfDay(minutes: number) {
  const time = new Date()
  time.setHours(0, minutes, 0, 0)
  return time
}

/** Where the time field starts when the task has no time yet. */
const firstTime = 9 * 60

/**
 * «Расписание»: the time changes only when «Готово» saves it, and «Убрать время» empties it
 * first. A failed save keeps «Расписание» open with the chosen time. An undated task cannot have a
 * time; choosing its day is #139.
 */
export function ScheduleSheet({
  minutes,
  undated,
  save,
  onClose,
}: {
  minutes: number | null
  undated: boolean
  save: (minutes: number | null) => Promise<boolean>
  onClose: () => void
}) {
  const colors = useColors()
  const [draft, setDraft] = useState(minutes)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  async function done() {
    setSaving(true)
    const saved = await save(draft)
    setSaving(false)
    setFailed(!saved)
    if (saved) onClose()
  }
  return (
    <Sheet
      title="Расписание"
      onClose={onClose}
      footer={
        <>
          <Action
            label="Убрать время"
            variant="text"
            disabled={draft === null}
            onPress={() => setDraft(null)}
          />
          <View style={{ flex: 1 }} />
          <Action label="Отмена" variant="text" onPress={onClose} />
          <Action label="Готово" disabled={saving || undated} onPress={() => void done()} />
        </>
      }
    >
      <TimeField
        label="Время"
        value={draft === null ? null : timeOfDay(draft)}
        initial={timeOfDay(firstTime)}
        valueText={draft === null ? 'Не задано' : formatPlannedTime(draft)}
        disabled={undated}
        onChange={(time) => setDraft(minutesOfDay(time))}
      />
      {undated && (
        <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
          Время можно задать только задаче с датой.
        </Text>
      )}
      {failed && <Alert>Не удалось сохранить задачу. Повторите попытку.</Alert>}
    </Sheet>
  )
}

export function ScheduleChip({
  label,
  disabled = false,
  onPress,
}: {
  label: string
  disabled?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Открывает расписание"
      accessibilityState={{ disabled }}
      testID="schedule-chip"
      disabled={disabled}
      onPress={onPress}
      hitSlop={touchSlop}
      style={({ pressed }) => ({
        alignSelf: 'flex-start',
        minHeight: controlHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-3'],
        borderRadius: 12,
        backgroundColor: pressed ? colors.accent : colors.secondary,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <CalendarDays size={dimensions['icon-small']} color={colors['secondary-foreground']} />
      <Text
        style={{
          color: colors['secondary-foreground'],
          fontSize: typography.body.size,
          fontWeight: '500',
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
