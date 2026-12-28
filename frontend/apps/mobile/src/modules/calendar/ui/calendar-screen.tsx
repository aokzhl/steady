import type { CalendarGroup, TaskOccurrence } from '@steady/task-sync'
import { dayTitle, monthOf, monthTitle } from '@steady/task-sync/calendar'
import { firstLoadTitle } from '@steady/task-sync/task-list'
import { observer } from 'mobx-react-lite'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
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
import { useShownAgain, whileStale } from '@/shared/lib/shown-again'
import { spacing } from '@/shared/ui/theme'
import { CalendarPlace } from '../model/calendar-place'
import { CalendarRows } from '../model/calendar-rows'
import { DayTasks, UndatedTasks } from './calendar-tasks'
import { MonthGrid } from './month-grid'
import { MonthControls, MonthHeading } from './month-heading'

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
  const [place] = useState(() => new CalendarPlace(space.stores))
  /** The task just created, by its id, until its row was brought into view. */
  const [added, setAdded] = useState<string | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  /** Goes to the day of a new task, or opens the group that has it without one. */
  function showAdded(task: TaskOccurrence, { details }: { details: boolean }) {
    const day = task.scheduledOn ?? null
    if (day !== null) place.choose(day)
    else place.fold(task.series ? 'week' : 'undated', false)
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
  place: CalendarPlace
  added: string | null
  onAddedShown: () => void
  /** The task whose details are to open, by its id. */
  opening: string | null
  onOpened: () => void
}) {
  const { today } = useTasks()
  const { day, month } = place
  const [shown] = useState(() => new CalendarRows(space.stores, place))
  const tasks = useOpenTasks(space, shown)
  const { open } = tasks
  // What was drawn before another module was open is not shown again: what is new draws itself first.
  const { stale, renew } = useShownAgain()
  useEffect(renew, [renew])
  const isStale = stale || shown.isStale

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

  /** Tells a month that came to the screen, which the control that brought it does not. */
  const choose = useCallback(
    (next: string) => {
      const { month } = place
      place.choose(next)
      if (monthOf(next) !== month) tell(monthTitle(monthOf(next)))
    },
    [place],
  )

  const loading = space.storage && firstLoadTitle(space.storage.firstLoad)
  /** Whether nothing to show means that there are no tasks. */
  const isWhole = space.storage !== null && loading === null
  const { isUnreadable } = space
  const rows = { shown, actions: tasks.actions, added, addedRow }
  return (
    <View style={{ gap: spacing['space-3'] }}>
      <View>
        <MonthHeading
          month={month}
          {...(!isUnreadable && {
            view: { completed: place.showsCompleted, onChange: place.showCompleted },
          })}
        />
        {!isUnreadable && (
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
              shown={isStale ? null : shown}
              onChoose={choose}
            />
          </View>
        )}
      </View>
      <TaskProblems tasks={tasks} />
      {isUnreadable && <ReadError retrying={space.isRetrying} onRetry={() => void space.retry()} />}
      {!isUnreadable && (
        <View style={[{ gap: spacing['space-3'] }, whileStale(isStale)]}>
          <DayTasks
            {...rows}
            day={day}
            empty={shown.isRead ? (isWhole ? 'На этот день задач нет' : loading) : null}
          />
          {groups.map((group) => (
            <UndatedTasks key={group} {...rows} group={group} place={place} loaded={isWhole} />
          ))}
        </View>
      )}
      <OpenedDetails tasks={tasks} />
    </View>
  )
})
