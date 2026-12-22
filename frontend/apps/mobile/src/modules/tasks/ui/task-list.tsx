import CalendarDays from 'lucide-react-native/icons/calendar-days'
import Check from 'lucide-react-native/icons/check'
import type { TaskList, TaskListItem } from '@steady/task-sync'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import {
  emptyListTitle,
  firstLoadTitle,
  hasQuickAdd,
  listSections,
  listTitle,
  quickAddDay,
  type TaskListSection,
} from '@steady/task-sync/task-list'
import { formatPlannedTime, minutesOfDay, scheduleChipLabel } from '@steady/task-sync/task-row'
import { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { ScreenHeading, useScreenScroll } from '@/shared/ui/screen'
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
import { dateCaption } from '../model/date-caption'
import { useTaskList, type TaskStorage } from '../model/task-list'
import { EmptyList, ReadError, TaskGroup, TaskRow, TaskRows } from './task-row'
import { useRestoredTasks, useTasks, type Space } from './tasks-provider'
import { ToolMenu } from './tool-menu'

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
 * first. A failed save keeps «Расписание» open with the chosen time. An undated task cannot have a
 * time; choosing its day is #139.
 */
function ScheduleSheet({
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

function ScheduleChip({ label, onPress }: { label: string; onPress: () => void }) {
  const colors = useColors()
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

type OpenedList = ReturnType<typeof useTaskList>

/** The details of a task: its title, the schedule chip with «Расписание», «Фокус ▾» and the mark. */
function TaskDetails({
  task,
  today,
  complete,
  saveTime,
  onClose,
}: {
  task: TaskListItem
  today: string
  complete: OpenedList['complete']
  saveTime: OpenedList['saveTime']
  onClose: () => void
}) {
  const [scheduling, setScheduling] = useState(false)
  const colors = useColors()
  const minutes = task.plannedTime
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
      <ScheduleChip
        label={scheduleChipLabel(minutes, { day: task.scheduledOn, today })}
        onPress={() => setScheduling(true)}
      />
      {complete.isError && <Alert>{markFailed}</Alert>}
      {scheduling && (
        <ScheduleSheet
          minutes={minutes}
          undated={task.scheduledOn === null}
          save={(value) => saveTime(task.id, value)}
          onClose={() => setScheduling(false)}
        />
      )}
    </Sheet>
  )
}

/** The name of the list region for assistive technologies. */
const regionNames: Record<TaskList, string> = {
  all: 'Все задачи',
  today: 'Задачи на сегодня',
  tomorrow: 'Задачи на завтра',
  next7: 'Задачи на следующие 7 дней',
  inbox: 'Входящие задачи',
  completed: 'Выполненные задачи',
  deleted: 'Удалённые задачи',
}

/**
 * What a list without tasks tells: that they are still to come from Focus, or what it lacks and
 * how to add a task, the first of all or one the list shows with its day.
 */
function emptyList(list: TaskList, today: string, { empty, firstLoad }: TaskStorage) {
  const loading = firstLoadTitle(firstLoad)
  if (loading !== null) return { title: loading, hint: null }
  const title = emptyListTitle(list, empty)
  if (empty && hasQuickAdd(list)) return { title, hint: 'Добавьте первую задачу кнопкой ＋' }
  return { title, hint: quickAddDay(list, today) === null ? null : 'Добавьте задачу кнопкой ＋' }
}

/** The current day above the title of the list; nothing until the current list is known. */
export function ListHeading() {
  const tasks = useRestoredTasks()
  if (!tasks) return null
  const { list, today } = tasks
  return <ScreenHeading caption={dateCaption(today)} title={listTitle(list)} />
}

/** The current list of the guest or an account; nothing until both are known. */
export function TaskListView() {
  const tasks = useRestoredTasks()
  // Another list starts anew: its errors, folded groups and open details are its own.
  return tasks?.space && <OpenList key={tasks.list} space={tasks.space} />
}

/**
 * The list live from the open task space, in its groups, and the details of the task the user
 * opens. Guest tasks have no delivery note.
 */
function OpenList({ space }: { space: Space }) {
  const { list, today } = useTasks()
  const { added, clearAdded } = space
  const scroll = useScreenScroll()
  const { items, day, failed, complete, saveTime } = useTaskList(
    space.owner,
    list,
    today,
    space.opening,
  )
  const unreadable = failed || space.unreadable
  const [openId, setOpenId] = useState<string | null>(null)
  const [folded, setFolded] = useState<readonly string[]>([])
  const opened = items?.find((item) => item.id === openId) ?? null
  // The details close with a task that left the list, and stay closed if it comes back.
  if (items && openId !== null && !opened) setOpenId(null)
  const sections = items ? listSections(list, items) : []
  const addedTo = sections.find((section) => section.items.some((item) => item.id === added))?.key
  useEffect(() => scroll.toStart(), [scroll])
  // A task added to a folded group unfolds it.
  if (addedTo !== undefined && folded.includes(addedTo))
    setFolded(folded.filter((key) => key !== addedTo))
  useEffect(() => {
    if (addedTo === undefined) return
    // A new task has no time and is the latest, so it ends its list.
    scroll.toEnd()
    clearAdded()
  }, [scroll, addedTo, clearAdded])
  const rows = (section: TaskListSection) =>
    section.items.map((item) => (
      <TaskRow
        key={item.id}
        title={item.title}
        completed={item.completed}
        day={item.scheduledOn}
        today={day}
        minutes={item.plannedTime}
        completedAt={list === 'completed' ? item.completedAt : null}
        delivery={item.delivery}
        onCompletedChange={(completed) => complete.mutate({ id: item.id, completed })}
        onOpen={() => setOpenId(item.id)}
      />
    ))
  return (
    <>
      {complete.isError && !opened && <Alert>{markFailed}</Alert>}
      {unreadable && <ReadError retrying={space.retrying} onRetry={space.retry} />}
      {!unreadable && items?.length === 0 && space.storage && (
        <EmptyList {...emptyList(list, today, space.storage)} />
      )}
      {!unreadable && sections.length > 0 && (
        <View accessibilityLabel={regionNames[list]} style={{ gap: spacing['space-3'] }}>
          {sections.map((section) =>
            section.title === null ? (
              <TaskRows key={section.key}>{rows(section)}</TaskRows>
            ) : (
              <TaskGroup
                key={section.key}
                title={section.title}
                open={section.open}
                expanded={!folded.includes(section.key)}
                onToggle={() =>
                  setFolded((keys) =>
                    keys.includes(section.key)
                      ? keys.filter((key) => key !== section.key)
                      : [...keys, section.key],
                  )
                }
              >
                {rows(section)}
              </TaskGroup>
            ),
          )}
        </View>
      )}
      {opened && (
        <TaskDetails
          task={opened}
          today={today}
          complete={complete}
          saveTime={saveTime}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  )
}
