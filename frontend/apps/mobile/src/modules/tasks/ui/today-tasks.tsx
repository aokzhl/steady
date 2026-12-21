import CalendarDays from 'lucide-react-native/icons/calendar-days'
import Check from 'lucide-react-native/icons/check'
import { formatPlannedTime, minutesOfDay, scheduleChipLabel } from '@steady/task-sync/task-row'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Sheet } from '@/shared/ui/sheet'
import { TimeField } from '@/shared/ui/time-field'
import { dimensions, spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'
import { AccountDayTasks } from './account-day-tasks'
import { TaskList, TaskRow } from './task-row'
import { DemoTaskProvider, useDemoTask } from './task-session'
import { ToolMenu } from './tool-menu'

const title = 'Подготовить план на день'

function SaveError() {
  const colors = useColors()
  return (
    <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
      Не удалось сохранить задачу. Повторите попытку.
    </Text>
  )
}

/** «Расписание»: the time changes only when «Готово» saves it. */
function ScheduleSheet({ onClose }: { onClose: () => void }) {
  const { time, setTime, saveFailed } = useDemoTask()
  const [draft, setDraft] = useState(time)
  const [saving, setSaving] = useState(false)
  async function save() {
    setSaving(true)
    const saved = await setTime(draft)
    setSaving(false)
    if (saved) onClose()
  }
  return (
    <Sheet
      title="Расписание"
      onClose={onClose}
      footer={
        <>
          <View style={{ flex: 1 }} />
          <Action label="Отмена" variant="text" onPress={onClose} />
          <Action label="Готово" disabled={saving} onPress={() => void save()} />
        </>
      }
    >
      <TimeField
        label="Время"
        value={draft}
        valueText={formatPlannedTime(minutesOfDay(draft))}
        onChange={setDraft}
      />
      {saveFailed && <SaveError />}
    </Sheet>
  )
}

function ScheduleChip({ minutes, onPress }: { minutes: number; onPress: () => void }) {
  const colors = useColors()
  const label = scheduleChipLabel(minutes)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Открывает расписание"
      onPress={onPress}
      // The chip is drawn 40 high; its touch area still reaches the platform's target.
      hitSlop={(touchTarget - 40) / 2}
      style={({ pressed }) => ({
        alignSelf: 'flex-start',
        minHeight: 40,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-3'],
        borderRadius: 12,
        backgroundColor: pressed ? colors.accent : colors.secondary,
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

function TaskDetails({ onClose }: { onClose: () => void }) {
  const { time, completed, setCompleted, saveFailed } = useDemoTask()
  const [scheduling, setScheduling] = useState(false)
  const colors = useColors()
  return (
    <Sheet
      title="Детали задачи"
      onClose={onClose}
      onBack={onClose}
      footer={
        <>
          <ToolMenu title={title} variant="details" />
          <Action
            label={completed ? 'Выполнено' : 'Выполнить'}
            variant="text"
            icon={Check}
            onPress={() => void setCompleted(!completed)}
          />
        </>
      }
    >
      <Text
        accessibilityRole="header"
        style={{
          color: colors.foreground,
          fontSize: dimensions['detail-title'] + 2,
          lineHeight: (dimensions['detail-title'] + 2) * 1.25,
          fontWeight: '700',
          letterSpacing: -0.8,
          textDecorationLine: completed ? 'line-through' : 'none',
        }}
      >
        {title}
      </Text>
      <ScheduleChip minutes={minutesOfDay(time)} onPress={() => setScheduling(true)} />
      {saveFailed && <SaveError />}
      {scheduling && <ScheduleSheet onClose={() => setScheduling(false)} />}
    </Sheet>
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
  const { time, completed, setCompleted } = useDemoTask()
  const [details, setDetails] = useState(false)
  return (
    <>
      <TaskList label="Задачи на сегодня">
        <TaskRow
          title={title}
          completed={completed}
          minutes={minutesOfDay(time)}
          onCompletedChange={(value) => void setCompleted(value)}
          onOpen={() => setDetails(true)}
        />
      </TaskList>
      {details && <TaskDetails onClose={() => setDetails(false)} />}
    </>
  )
}
