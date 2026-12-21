import CalendarDays from 'lucide-react-native/icons/calendar-days'
import Check from 'lucide-react-native/icons/check'
import type { TaskOccurrence } from '@steady/task-sync'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { formatPlannedTime, minutesOfDay, scheduleChipLabel } from '@steady/task-sync/task-row'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Sheet } from '@/shared/ui/sheet'
import { TimeField } from '@/shared/ui/time-field'
import {
  controlHeight,
  dimensions,
  spacing,
  touchSlop,
  typography,
  useColors,
} from '@/shared/ui/theme'
import { useDayTasks } from '../model/day-tasks'
import { EmptyDay, TaskList, TaskRow } from './task-row'
import { ToolMenu } from './tool-menu'

function Alert({ children }: { children: string }) {
  const colors = useColors()
  return (
    <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
      {children}
    </Text>
  )
}

const markFailed = 'Не удалось изменить отметку. Повторите попытку.'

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
 * first. A failed save keeps «Расписание» open with the chosen time.
 */
function ScheduleSheet({
  minutes,
  save,
  onClose,
}: {
  minutes: number | null
  save: (minutes: number | null) => Promise<boolean>
  onClose: () => void
}) {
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
          <Action label="Готово" disabled={saving} onPress={() => void done()} />
        </>
      }
    >
      <TimeField
        label="Время"
        value={draft === null ? null : timeOfDay(draft)}
        initial={timeOfDay(firstTime)}
        valueText={draft === null ? 'Не задано' : formatPlannedTime(draft)}
        onChange={(time) => setDraft(minutesOfDay(time))}
      />
      {failed && <Alert>Не удалось сохранить задачу. Повторите попытку.</Alert>}
    </Sheet>
  )
}

function ScheduleChip({ minutes, onPress }: { minutes: number | null; onPress: () => void }) {
  const colors = useColors()
  const label = scheduleChipLabel(minutes)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Открывает расписание"
      testID="schedule-chip"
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

type DayTasks = ReturnType<typeof useDayTasks>

/** The details of a task: its title, the schedule chip with «Расписание», «Фокус ▾» and the mark. */
function TaskDetails({
  task,
  complete,
  saveTime,
  onClose,
}: {
  task: TaskOccurrence
  complete: DayTasks['complete']
  saveTime: DayTasks['saveTime']
  onClose: () => void
}) {
  const [scheduling, setScheduling] = useState(false)
  const colors = useColors()
  const minutes = task.plannedTime ?? null
  return (
    <Sheet
      title="Детали задачи"
      onClose={onClose}
      onBack={onClose}
      footer={
        <>
          <ToolMenu title={task.title} variant="details" />
          <Action
            label={task.completed ? 'Выполнено' : 'Выполнить'}
            variant="text"
            icon={Check}
            // Until the user can choose between the local and Focus's mark, it stays.
            disabled={awaitsChoice(task.delivery)}
            onPress={() => complete.mutate({ id: task.id, completed: !task.completed })}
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
          textDecorationLine: task.completed ? 'line-through' : 'none',
        }}
      >
        {task.title}
      </Text>
      <ScheduleChip minutes={minutes} onPress={() => setScheduling(true)} />
      {complete.isError && <Alert>{markFailed}</Alert>}
      {scheduling && (
        <ScheduleSheet
          minutes={minutes}
          save={(value) => saveTime(task.id, value)}
          onClose={() => setScheduling(false)}
        />
      )}
    </Sheet>
  )
}

/**
 * Today of the guest or an account: the day's tasks live from the open task space and the
 * details of the task the user opens. Guest tasks have no delivery note.
 */
export function TodayTasks({ owner, day }: { owner: string; day: string }) {
  const { tasks, failed, complete, saveTime } = useDayTasks(owner, day)
  const [openId, setOpenId] = useState<string | null>(null)
  const opened = tasks?.find((task) => task.id === openId) ?? null
  if (failed) return <Alert>Не удалось открыть задачи.</Alert>
  if (!tasks) return null
  return (
    <>
      {complete.isError && !opened && <Alert>{markFailed}</Alert>}
      {tasks.length === 0 ? (
        <EmptyDay />
      ) : (
        <TaskList label="Задачи на сегодня">
          {tasks.map((task) => (
            <TaskRow
              key={task.id}
              title={task.title}
              completed={task.completed}
              minutes={task.plannedTime ?? null}
              delivery={task.delivery}
              onCompletedChange={(completed) => complete.mutate({ id: task.id, completed })}
              onOpen={() => setOpenId(task.id)}
            />
          ))}
        </TaskList>
      )}
      {opened && (
        <TaskDetails
          task={opened}
          complete={complete}
          saveTime={saveTime}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  )
}
