import { useState } from 'react'
import { Text, View, Pressable } from 'react-native'
import { Controller, useForm } from 'react-hook-form'
import { Action } from '../../ui/action'
import { CheckField } from '../../ui/checkbox'
import { FormSheet } from '../../ui/form-sheet'
import { Screen } from '../../ui/screen'
import { formatTime, TimeField } from '../../ui/time-field'
import { dimensions, spacing, typography, useColors } from '../../ui/theme'
import { useDemoTask } from './task-session'

const title = 'Подготовить план на день'

function TaskDetails({
  time,
  status,
  onSave,
  onClose,
}: {
  time: Date
  status: string
  onSave: (time: Date) => void
  onClose: () => void
}) {
  const colors = useColors()
  const { control, handleSubmit } = useForm({ defaultValues: { time } })
  return (
    <FormSheet title={title} visible onClose={onClose}>
      <Text style={{ color: colors.foreground }}>{status}</Text>
      <Controller
        name="time"
        control={control}
        render={({ field }) => <TimeField value={field.value} onChange={field.onChange} />}
      />
      <Action label="Готово" onPress={handleSubmit(({ time }) => onSave(time))} />
      <Action label="Назад" variant="text" onPress={onClose} />
    </FormSheet>
  )
}

export function TodayTasks() {
  const { time, setTime, completed, setCompleted } = useDemoTask()
  const status = completed ? 'Выполнено' : 'Запланировано'
  const [panel, setPanel] = useState<'details' | 'tools' | null>(null)
  const colors = useColors()
  return (
    <Screen title="Сегодня">
      <View
        style={{
          backgroundColor: colors.card,
          borderRadius: dimensions['surface-radius'],
          padding: spacing['space-4'],
          gap: spacing['space-3'],
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={() => setPanel('details')}
          style={{ minHeight: 48, justifyContent: 'center' }}
        >
          <Text
            style={{
              color: colors.foreground,
              fontSize: typography.heading.size,
              fontWeight: '600',
              textDecorationLine: completed ? 'line-through' : 'none',
            }}
          >
            {title}
          </Text>
        </Pressable>
        <Text style={{ color: colors['muted-foreground'] }}>{formatTime(time)}</Text>
        <Text style={{ color: colors.foreground }}>{status}</Text>
        <CheckField label="Отметить выполнение" value={completed} onValueChange={setCompleted} />
        <Action label="Инструменты времени" variant="outlined" onPress={() => setPanel('tools')} />
      </View>
      {panel === 'details' && (
        <TaskDetails
          time={time}
          status={status}
          onSave={(value) => {
            setTime(value)
            setPanel(null)
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'tools' && (
        <FormSheet title="Инструменты времени" visible onClose={() => setPanel(null)}>
          <Text style={{ color: colors.foreground }}>Помодоро</Text>
          <Text style={{ color: colors.foreground }}>Секундомер</Text>
          <Action label="Назад" onPress={() => setPanel(null)} />
        </FormSheet>
      )}
    </Screen>
  )
}
