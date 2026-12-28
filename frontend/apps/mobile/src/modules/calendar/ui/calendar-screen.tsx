import type { CalendarGroup, TaskOccurrence } from '@steady/task-sync'
import { byDay, dayTitle, isInCalendar, monthOf, monthTitle } from '@steady/task-sync/calendar'
import { firstLoadTitle } from '@steady/task-sync/task-list'
import { observer } from 'mobx-react-lite'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, View, type HostInstance } from 'react-native'
import {
  NewTaskOn,
  OpenedDetails,
  ReadError,
  TaskNotice,
  TaskProblems,
  useOpenTasks,
  useRestoredTasks,
  useTasks,
  type OpenSpace,
} from '@/modules/tasks'
import { ScreenContent, useScreenScroll } from '@/shared/ui/screen'
import { whileStale } from '@/shared/lib/shown-again'
import { spacing } from '@/shared/ui/theme'
import { useCalendarPlace } from '../model/calendar-place'
import { usePeriodTasks } from '../model/period-tasks'
import { DayTasks, UndatedTasks } from './calendar-tasks'
import { MonthGrid } from './month-grid'
import { MonthControls, MonthHeading } from './month-heading'

type Place = NonNullable<ReturnType<typeof useCalendarPlace>>

const noTasks: ReadonlyMap<string, never[]> = new Map()
const groups = ['undated', 'week'] as const satisfies CalendarGroup[]

const tell = (text: string) =>
  AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })

/**
 * «Календарь»: a month with the tasks of its chosen day under it, then the ones without a day. They are
 * the occurrences of the lists, so a mark shows in both. `covered` is how high the bar of the modules
 * stands over it, and `children` tells why there are no tasks to show.
 */
export const CalendarScreen = observer(function CalendarScreen({
  covered,
  children,
}: {
  covered: number
  children?: ReactNode
}) {
  const tasks = useRestoredTasks()
  if (!tasks) return null
  if (!tasks.space)
    return (
      <ScreenContent covered={covered}>
        <MonthHeading month={monthOf(tasks.today)} />
        {children}
      </ScreenContent>
    )
  return <RestoredCalendar space={tasks.space} covered={covered} />
})

/** The calendar once its last place is known. */
const RestoredCalendar = observer(function RestoredCalendar({
  space,
  covered,
}: {
  space: OpenSpace
  covered: number
}) {
  const { today } = useTasks()
  const place = useCalendarPlace(space.owner, today, space.opening)
  /** The task just created, by its id, until its row was brought into view. */
  const [added, setAdded] = useState<string | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  if (place === null) return null
  /** Goes to the day of a new task, or opens the group that has it without one. */
  function showAdded(task: TaskOccurrence, { details }: { details: boolean }) {
    const day = task.scheduledOn ?? null
    if (day !== null) place!.choose(day)
    else place!.fold(task.series ? 'week' : 'undated', false)
    setAdded(task.id)
    if (details) setOpening(task.id)
    space.tellAdded(task)
  }
  return (
    <ScreenContent
      covered={covered}
      floating={<NewTaskOn day={place.day} onAdded={showAdded} />}
      notice={<TaskNotice />}
    >
      <Calendar
        space={space}
        place={place}
        added={added}
        onAddedShown={() => setAdded(null)}
        opening={opening}
        onOpened={() => setOpening(null)}
      />
    </ScreenContent>
  )
})

const Calendar = observer(function Calendar({
  space,
  place,
  added,
  onAddedShown,
  opening,
  onOpened,
}: {
  space: OpenSpace
  place: Place
  added: string | null
  onAddedShown: () => void
  /** The task whose details are to open, by its id. */
  opening: string | null
  onOpened: () => void
}) {
  const { today, expanded } = useTasks()
  const { day, month, completed, folded } = place
  const { read, failed, stale } = usePeriodTasks(space.owner, month, today, space.opening)
  const unreadable = failed || space.isUnreadable
  const period = read?.tasks ?? null
  const isRead = read?.month === month
  const days = useMemo(
    () =>
      period === null
        ? noTasks
        : byDay(period.planned.filter((item) => isInCalendar(item, completed))),
    [period, completed],
  )
  const ofDay = days.get(day)
  const rows = useMemo(
    () => period && [...(ofDay ?? []), ...period.undated, ...period.week],
    [period, ofDay],
  )
  const all = useMemo(
    () => period && [...period.planned, ...period.undated, ...period.week],
    [period],
  )
  const tasks = useOpenTasks(space, rows, all)
  const { open } = tasks

  // The full form of a new task and the search open details here at once, wherever the task shows.
  const { found, clearFound } = space
  const foundHere = found?.module === 'calendar' ? found.id : null
  const toOpen = opening ?? foundHere
  useEffect(() => {
    if (toOpen === null) return
    open(toOpen, true)
    onOpened()
    if (foundHere !== null) clearFound()
  })

  const scroll = useScreenScroll()
  const addedRow = useRef<HostInstance>(null)
  useEffect(() => {
    if (added === null || addedRow.current === null) return
    scroll.reveal(addedRow)
    onAddedShown()
  })

  const latest = useRef(place)
  useEffect(() => {
    latest.current = place
  })
  /** Tells a month that came to the screen, which the control that brought it does not. */
  const choose = useCallback((next: string) => {
    const { month, choose } = latest.current
    choose(next)
    if (monthOf(next) !== month) tell(monthTitle(monthOf(next)))
  }, [])

  const loading = space.storage && firstLoadTitle(space.storage.firstLoad)
  /** Whether nothing to show means that there are no tasks. */
  const isWhole = space.storage !== null && loading === null
  const row = { today: read?.today ?? today, expanded, actions: tasks.actions, added, addedRow }
  return (
    <View style={{ gap: spacing['space-3'] }}>
      <View>
        <MonthHeading
          month={month}
          {...(!unreadable && { view: { completed, onChange: place.showCompleted } })}
        />
        {!unreadable && (
          <View style={{ marginTop: spacing['space-2'], gap: spacing['space-1'] }}>
            <MonthControls
              onTurn={(count) => tell(monthTitle(monthOf(place.turn(count))))}
              onToday={() => {
                place.choose(today)
                tell(`${monthTitle(monthOf(today))}, ${dayTitle(today, today)}`)
              }}
            />
            <MonthGrid
              month={month}
              today={today}
              chosen={day}
              // The numbers of the days stay while the tasks are read anew.
              tasks={stale ? noTasks : days}
              isRead={isRead && !stale}
              onChoose={choose}
            />
          </View>
        )}
      </View>
      <TaskProblems tasks={tasks} />
      {unreadable && <ReadError retrying={space.isRetrying} onRetry={() => void space.retry()} />}
      {!unreadable && (
        <View style={[{ gap: spacing['space-3'] }, whileStale(stale)]}>
          <DayTasks
            {...row}
            day={day}
            items={ofDay ?? []}
            empty={isRead ? (isWhole ? 'На этот день задач нет' : loading) : null}
          />
          {period !== null &&
            groups.map(
              (group) =>
                // The tasks of an account come one after another at first.
                (isWhole || period[group].length > 0) && (
                  <UndatedTasks
                    {...row}
                    key={group}
                    group={group}
                    items={period[group]}
                    folded={folded.includes(group)}
                    onFold={(next) => place.fold(group, next)}
                  />
                ),
            )}
        </View>
      )}
      <OpenedDetails tasks={tasks} />
    </View>
  )
})
