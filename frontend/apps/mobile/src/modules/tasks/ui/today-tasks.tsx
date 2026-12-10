import { useState } from 'react'
import { Text, View, Pressable } from 'react-native'
import { Controller, useForm } from 'react-hook-form'
import { Action } from '@/shared/ui/action'
import { CheckField } from '@/shared/ui/checkbox'
import { FormSheet } from '@/shared/ui/form-sheet'
import { formatTime, TimeField } from '@/shared/ui/time-field'
import { dimensions, spacing, typography, useColors } from '@/shared/ui/theme'
import { AccountDayTasks } from './account-day-tasks'
import { DemoTaskProvider, useDemoTask } from './task-session'

const title = 'Подготовить план на день'

function TaskDetails({
  time,
  status,
  saveFailed,
  onSave,
  onClose,
}: {
  time: Date
  status: string
  saveFailed: boolean
  onSave: (time: Date) => Promise<void>
  onClose: () => void
}) {
  const colors = useColors()
  const { control, handleSubmit, formState } = useForm({ defaultValues: { time } })
  return (
    <FormSheet title={title} visible onClose={onClose}>
      <Text style={{ color: colors.foreground }}>{status}</Text>
      <Controller
        name="time"
        control={control}
        render={({ field }) => <TimeField value={field.value} onChange={field.onChange} />}
      />
      {saveFailed && (
        <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
          Не удалось сохранить задачу. Повторите попытку.
        </Text>
      )}
      <Action
        label="Готово"
        disabled={formState.isSubmitting}
        onPress={handleSubmit(({ time }) => onSave(time))}
      />
      <Action label="Назад" variant="text" onPress={onClose} />
    </FormSheet>
  )
}

// The guest keeps the local demo task; an account works with its synced tasks.
export function TodayTasks({ owner }: { owner: string }) {
  if (owner !== 'guest') return <AccountDayTasks owner={owner} />
  return (
    <DemoTaskProvider key={owner} owner={owner}>
      <TodayTaskList />
    </DemoTaskProvider>
  )
}

function TodayTaskList() {
  const { time, setTime, completed, setCompleted, saveFailed } = useDemoTask()
  const status = completed ? 'Выполнено' : 'Запланировано'
  const [panel, setPanel] = useState<'details' | 'tools' | null>(null)
  const colors = useColors()
  return (
    <>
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
          saveFailed={saveFailed}
          onSave={async (value) => {
            if (await setTime(value)) setPanel(null)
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
    </>
  )
}
