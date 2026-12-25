import { useCallback, useId, useLayoutEffect, useMemo, useRef, type Ref } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import {
  byDay,
  dayTitle,
  isInCalendar,
  monthDays,
  monthOf,
  monthTitle,
  shiftMonth,
  shownMonth,
} from '@steady/task-sync/calendar'
import { firstLoadTitle } from '@steady/task-sync/task-list'
import {
  DeskInspector,
  markNotSaved,
  NoticeStatus,
  ReadError,
  skipNotSaved,
  useRestoredTasks,
  useTaskDesk,
  useTasks,
  type OpenSpace,
} from '@/modules/tasks'
import type { TaskListItem } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Swap } from '@/shared/ui/motion'
import { emptyMonthNote, keptMonth } from '../model/month'
import { useTaskDrag } from '../model/task-drag'
import { DayList } from './day-list'
import { MonthGrid } from './month-grid'
import { UndatedTasks } from './undated-tasks'

/**
 * «Календарь»: the month with the tasks of its days, or one day with all of them, and the details of a
 * task beside it. It shows the occurrences of the lists themselves, never copies.
 */
export const CalendarWorkspace = observer(function CalendarWorkspace() {
  const tasks = useRestoredTasks()
  if (tasks?.space) return <OpenCalendar space={tasks.space} />
  // Without a space, as while the account context is checked, there is nothing to show.
  return (
    <main data-task-list="" className="workspace calendar-page">
      {tasks && <CalendarHeading />}
    </main>
  )
})

const OpenCalendar = observer(function OpenCalendar({ space }: { space: OpenSpace }) {
  const { today, calendar, place } = useTasks()
  const { moveCalendar } = place
  const { firstLoad, listFocus, lists, plain } = space
  const { notSaved } = plain
  const { day, completed } = calendar
  const month = shownMonth(calendar, today)
  const days = useMemo(() => monthDays(month), [month])
  const { items, reading, failed } = plain.period
  const planned = useMemo(
    () => byDay((items?.planned ?? []).filter((item) => isInCalendar(item, completed))),
    [items, completed],
  )
  const itemsOf = (day: string): readonly TaskListItem[] => planned.get(day) ?? []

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
  const all = useMemo(() => items && [...items.planned, ...items.undated, ...items.week], [items])
  const desk = useTaskDesk(space, day === null ? all : itemsOf(day), formBack, {
    // The month has previews of the tasks alone.
    childRows: day !== null,
  })
  /** The task just dropped, whose preview takes the focus where it is now. */
  const dropped = useRef<{ id: string; day: string | null } | null>(null)
  useLayoutEffect(() => {
    if (!dropped.current) return
    const { id, day } = dropped.current
    if (all?.find((item) => item.id === id)?.scheduledOn !== day) return
    const target = region.current?.querySelector(
      day === null ? '.calendar-side' : `[data-day="${day}"]`,
    )
    const preview =
      target?.querySelector<HTMLElement>(`[data-task-id="${id}"]`) ??
      target?.querySelector<HTMLElement>('.month-more')
    if (!preview) return
    dropped.current = null
    preview.focus({ preventScroll: true })
  })
  const drag = useTaskDrag({
    today,
    find: (id) => all?.find((item) => item.id === id) ?? null,
    onMove(item, day) {
      dropped.current = { id: item.id, day }
      // One that is not moved after all takes nothing later.
      void space.moveTask(item, day).then(() => (dropped.current = null))
    },
    onRefuse: (reason) => space.notice.show({ label: reason, undo: null }),
  })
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
  const openDay = (day: string) =>
    space.afterTitle(() => {
      enters.current = true
      // «К месяцу» returns to this month also on another day.
      moveCalendar({ month, day })
    })

  // Before the tasks of the account have reached this Mac, and before they are read, no month is empty.
  const loading = firstLoad && firstLoadTitle(firstLoad)
  const loaded = firstLoad !== null && loading === null
  const empty =
    day === null && loaded && items !== null && !reading
      ? emptyMonthNote(items.planned, month, completed)
      : null
  const alerts = [
    lists.projects.failure,
    lists.labels.failure,
    notSaved.completed && markNotSaved,
    // The details tell it at the field while they are open.
    notSaved.schedule &&
      !(desk.details.inDetails && notSaved.schedule.id === space.selection.selectedId) &&
      (notSaved.schedule.refusal ?? 'Не удалось перенести задачу. Повторите попытку.'),
    notSaved.skipped && skipNotSaved(notSaved.skipped.refusal),
  ].filter((alert) => typeof alert === 'string')
  return (
    <>
      <NoticeStatus notice={space.notice} />
      <main ref={region} data-task-list="" tabIndex={-1} className="workspace calendar-page">
        <CalendarHeading
          ref={heading}
          onBack={() => {
            leaves.current = day
            moveCalendar({ month: keptMonth(month, today), day: null })
          }}
        />
        {!desk.details.inDetails && desk.notice}
        {failed ? (
          <ReadError space={space} />
        ) : (
          <>
            <div className="calendar-options">
              <ShowCompleted
                checked={completed}
                onChange={(completed) => moveCalendar({ completed })}
              />
              <p role="status" className="calendar-note">
                <span className="sr-only">{day === null && monthTitle(month) + '. '}</span>
                {loading ?? empty}
              </p>
            </div>
            {alerts.map((alert) => (
              <p key={alert} role="alert" className="mb-3 text-sm text-destructive">
                {alert}
              </p>
            ))}
            <Swap of={day ?? month} className="calendar-body">
              {day === null ? (
                <div className="calendar-layout" {...drag.targets}>
                  <MonthGrid
                    month={month}
                    days={days}
                    today={today}
                    itemsOf={itemsOf}
                    desk={desk}
                    drag={drag}
                    onOpenDay={openDay}
                  />
                  <UndatedTasks items={items} loaded={loaded} desk={desk} drag={drag} />
                </div>
              ) : (
                <DayList
                  key={day}
                  day={day}
                  today={today}
                  items={reading ? null : itemsOf(day)}
                  loaded={loaded}
                  desk={desk}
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

/** The month or the open day, with the arrows between the months and «Сегодня». */
const CalendarHeading = observer(function CalendarHeading({
  ref,
  onBack,
}: {
  ref?: Ref<HTMLHeadingElement>
  /** «К месяцу» from an open day. */
  onBack?: () => void
}) {
  const { today, calendar, place } = useTasks()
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

function ShowCompleted({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <div className="calendar-filter">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(checked) => onChange(checked === true)}
      />
      <label htmlFor={id}>Показывать выполненные</label>
    </div>
  )
}
