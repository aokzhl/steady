import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, type Ref } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { dayTitle, monthOf, monthTitle, shiftMonth, shownMonth } from '@steady/task-sync/calendar'
import { firstLoadTitle } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import {
  DeskInspector,
  markNotSaved,
  ReadError,
  ShownRows,
  useOpenSpace,
  useRestoredPlace,
  useTaskDesk,
  useWindowPlace,
  type OpenSpace,
} from '@/modules/tasks'
import { NoticeStatus } from '@/shared/ui/notice'
import { useComputed } from '@/shared/lib/computed'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Swap } from '@/shared/ui/motion'
import { emptyMonthNote, keptMonth } from '../model/month'
import { TaskDrag } from '../model/task-drag'
import { DayList } from './day-list'
import { MonthGrid } from './month-grid'
import { UndatedTasks } from './undated-tasks'

const notMoved = 'Не удалось перенести задачу. Повторите попытку.'

/**
 * «Календарь»: the month with the tasks of its days, or one day with all of them, and the details of a
 * task beside it. It shows the occurrences of the lists themselves, never copies.
 */
export const CalendarWorkspace = observer(function CalendarWorkspace() {
  const place = useRestoredPlace()
  const space = useOpenSpace()
  if (space) return <OpenCalendar space={space} />
  // Without a space, as while the account context is checked, there is nothing to show.
  return (
    <main data-task-list="" className="workspace calendar-page">
      {place && <CalendarHeading />}
    </main>
  )
})

const OpenCalendar = observer(function OpenCalendar({ space }: { space: OpenSpace }) {
  const { today, calendar, place } = useWindowPlace()
  const { stores, listFocus } = space
  const { firstLoad } = space.opening
  const { day } = calendar
  const month = shownMonth(calendar, today)

  const region = useRef<HTMLElement>(null)
  /** «+» that opened the new task. */
  const opener = useRef<Element | null>(null)
  const { isShown: creating } = space.newTask
  useLayoutEffect(() => {
    if (creating) opener.current = document.activeElement
  }, [creating])
  const formBack = useCallback(() => {
    const { current } = opener
    const inside = current instanceof HTMLElement && region.current?.contains(current)
    return inside ? current : region.current
  }, [])
  const shown = useMemo(() => calendarRows(space), [space])
  const desk = useTaskDesk(space, shown, formBack)
  const { details, latest: openTask } = desk
  const { inDetails, trigger } = details
  const drag = useMemo(
    () =>
      new TaskDrag({
        today: () => stores.today,
        find(id) {
          const row = stores.calendar.find(id)
          return row && stores.tasks.itemOf(row)
        },
        onMove: (item, day) => space.rows.move(item, day),
        onRefuse: (reason) => space.notice.show({ label: reason, undo: null }),
      }),
    [space, stores],
  )
  useEffect(() => drag.stop, [drag])
  const handledFocus = useRef(listFocus)
  useLayoutEffect(() => {
    if (handledFocus.current === listFocus) return
    handledFocus.current = listFocus
    region.current?.focus({ preventScroll: true })
  }, [listFocus])

  const heading = useRef<HTMLHeadingElement>(null)
  /** The day that takes the focus as the month comes back, or the heading as a day opens. */
  const leaves = useRef<string | null>(null)
  const enters = useRef(false)
  useLayoutEffect(() => {
    if (day !== null && enters.current) heading.current?.focus({ preventScroll: true })
    else if (day === null && leaves.current !== null)
      region.current
        ?.querySelector<HTMLElement>(`[data-day="${leaves.current}"] .month-date`)
        ?.focus()
    enters.current = false
    leaves.current = null
  }, [day])
  const openDay = useCallback(
    (day: string) =>
      space.afterTitle(() => {
        enters.current = true
        // «К месяцу» returns to this month also on another day.
        place.moveCalendar({ month, day })
      }),
    [space, place, month],
  )

  // Before the tasks of the account have reached this Mac, and before they are read, no month is empty.
  const loading = firstLoad && firstLoadTitle(firstLoad)
  const loaded = firstLoad !== null && loading === null
  const previews = { space, shown, drag, inDetails, trigger, openTask }
  return (
    <>
      <NoticeStatus notice={space.notice} />
      <main ref={region} data-task-list="" tabIndex={-1} className="workspace calendar-page">
        <CalendarHeading
          ref={heading}
          onBack={() => {
            leaves.current = day
            place.moveCalendar({ month: keptMonth(month, today), day: null })
          }}
        />
        {!inDetails && desk.notice}
        {stores.isUnreadable ? (
          <ReadError space={space} />
        ) : (
          <>
            <div className="calendar-options">
              <ShowCompleted />
              <CalendarNote space={space} month={month} loading={loading} loaded={loaded} />
            </div>
            <CalendarProblems space={space} inDetails={inDetails} />
            <Swap of={day ?? month} className="calendar-body">
              {day === null ? (
                <div className="calendar-layout" {...drag.targets}>
                  <MonthGrid {...previews} month={month} today={today} onOpenDay={openDay} />
                  <UndatedTasks {...previews} loaded={loaded} />
                </div>
              ) : (
                <DayList
                  key={day}
                  {...{ space, shown, trigger, openTask }}
                  day={day}
                  today={today}
                  loaded={loaded}
                />
              )}
            </Swap>
          </>
        )}
      </main>
      <DeskInspector desk={desk} today={today} />
    </>
  )
})

/** The rows of the open day, or of the whole month, which has previews of the tasks alone. */
const calendarRows = ({ stores, selection }: OpenSpace) => {
  const view = () => stores.place.view ?? firstView
  return new ShownRows({
    ...{ tasks: stores.tasks, selection },
    rows() {
      const { day } = view().calendar
      return day === null ? stores.calendar.rows : stores.calendar.rowsOn(day)
    },
    expanded: () => (view().calendar.day === null ? null : view().expanded),
  })
}

/** What there is to say of the month beside its days: that it loads, or is empty. */
const CalendarNote = observer(function CalendarNote({
  space: { stores },
  month,
  loading,
  loaded,
}: {
  space: OpenSpace
  month: string
  loading: string | null
  loaded: boolean
}) {
  const { day } = useWindowPlace().calendar
  const empty = useComputed(() => {
    const { calendar, tasks } = stores
    const isKnown = calendar.isRead && !tasks.isTurning(stores.request)
    return isKnown ? emptyMonthNote(calendar.countIn(month)) : null
  }, [stores, month])
  return (
    <p role="status" className="calendar-note">
      <span className="sr-only">{day === null && monthTitle(month) + '. '}</span>
      {loading ?? (day === null && loaded && empty)}
    </p>
  )
})

/** Why the last commands of the calendar were not carried out. */
const CalendarProblems = observer(function CalendarProblems({
  space: { stores, selection },
  inDetails,
}: {
  space: OpenSpace
  inDetails: boolean
}) {
  const { projects, labels, tasks } = stores
  const move = tasks.problem('schedule')
  // The details tell it at the field while they are open.
  const isInDetails = inDetails && move?.id === selection.selectedId
  const alerts = [
    projects.problem?.text,
    labels.problem?.text,
    tasks.problem('completed') && markNotSaved,
    move && !isInDetails && (move.refused ? move.text : notMoved),
    tasks.problem('skipped')?.text,
  ].filter((alert) => typeof alert === 'string')
  return alerts.map((alert) => (
    <p key={alert} role="alert" className="mb-3 text-sm text-destructive">
      {alert}
    </p>
  ))
})

/** The month or the open day, with the arrows between the months and «Сегодня». */
const CalendarHeading = observer(function CalendarHeading({
  ref,
  onBack,
}: {
  ref?: Ref<HTMLHeadingElement>
  /** «К месяцу» from an open day. */
  onBack?: () => void
}) {
  const { today, calendar, place } = useWindowPlace()
  const { day } = calendar
  const month = shownMonth(calendar, today)
  const show = (month: string) => place.moveCalendar({ month: keptMonth(month, today), day: null })
  return (
    <header className="calendar-heading">
      <div className="min-w-0">
        {day !== null && (
          <Button type="button" variant="ghost" size="sm" className="mb-2 -ml-2" onClick={onBack}>
            <ArrowLeft /> К месяцу
          </Button>
        )}
        <h1 ref={ref} tabIndex={-1}>
          <Swap of={day ?? month}>{day === null ? monthTitle(month) : dayTitle(day, today)}</Swap>
        </h1>
      </div>
      <div className="heading-actions">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Предыдущий месяц"
          onClick={() => show(shiftMonth(month, -1))}
        >
          <ChevronLeft />
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => show(monthOf(today))}>
          Сегодня
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Следующий месяц"
          onClick={() => show(shiftMonth(month, 1))}
        >
          <ChevronRight />
        </Button>
      </div>
    </header>
  )
})

const ShowCompleted = observer(function ShowCompleted() {
  const { calendar, place } = useWindowPlace()
  const id = useId()
  return (
    <div className="calendar-filter">
      <Checkbox
        id={id}
        checked={calendar.completed}
        onCheckedChange={(checked) => place.moveCalendar({ completed: checked === true })}
      />
      <label htmlFor={id}>Показывать выполненные</label>
    </div>
  )
})
