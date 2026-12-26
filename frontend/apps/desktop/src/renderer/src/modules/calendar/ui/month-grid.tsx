import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import {
  addToDayLabel,
  dayTasksLabel,
  dayTitle,
  monthDays,
  monthOf,
  monthTitle,
} from '@steady/task-sync/calendar'
import { weekDays } from '@steady/task-sync/recurrence'
import { taskCountLabel } from '@steady/task-sync/task-list'
import { Button } from '@/shared/ui/button'
import { useComputed } from '@/shared/lib/computed'
import { linesIn, previewsShown } from '../model/previews'
import { TaskPreview, type PreviewPlace } from './task-preview'

type MonthGridProps = PreviewPlace & {
  /** `YYYY-MM`. */
  month: string
  today: string
  onOpenDay: (day: string) => void
}

/**
 * The month in whole weeks. It takes the height it is given, and a cell shows as many previews as fit it
 * with «Ещё N» for the others; the cells do not grow with their tasks.
 */
export const MonthGrid = ({ month, today, onOpenDay, ...place }: MonthGridProps) => {
  const days = useMemo(() => monthDays(month), [month])
  const [lines, setLines] = useState(1)
  /** Watches the first day, which is as high as the others. */
  const measure = useCallback((cell: HTMLElement) => {
    const sizes = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize[0]?.blockSize ?? 0
      // Before the next frame, so the previews never show at the size of before.
      // The details take the place of the month in a narrow window: it is back with the lines it had.
      if (height > 0) flushSync(() => setLines(linesIn(height)))
    })
    sizes.observe(cell)
    return () => sizes.disconnect()
  }, [])
  const weeks = days.flatMap((_day, index) => (index % 7 ? [] : [days.slice(index, index + 7)]))
  return (
    <div role="table" aria-label={'Календарь: ' + monthTitle(month)} className="month-grid">
      <div role="row" className="month-week month-weekdays">
        {weekDays.map(({ day, short, label }) => (
          <div key={day} role="columnheader" aria-label={label} className="month-weekday">
            {short}
          </div>
        ))}
      </div>
      {weeks.map((week) => (
        <div key={week[0]} role="row" className="month-week">
          {week.map((day) => (
            <MonthDay
              key={day}
              {...place}
              measure={day === days[0] ? measure : undefined}
              day={day}
              today={today}
              outside={monthOf(day) !== month}
              lines={lines}
              onOpen={onOpenDay}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

type MonthDayProps = PreviewPlace & {
  measure: ((cell: HTMLElement) => () => void) | undefined
  day: string
  today: string
  /** Whether it is of the month before or after. */
  outside: boolean
  /** How many lines fit under its number. */
  lines: number
  onOpen: (day: string) => void
}

/** A day with its own tasks: a change of another day does not draw it. */
const MonthDay = observer(function MonthDay({
  measure,
  day,
  today,
  outside,
  lines,
  onOpen,
  ...place
}: MonthDayProps) {
  const { space, shown, drag, trigger } = place
  const { notice, stores } = space
  const cell = useRef<HTMLDivElement>(null)
  const rows = stores.calendar.rowsOn(day)
  const count = previewsShown(rows.length, lines)
  const hidden = rows.length - count
  const isOver = useComputed(() => drag.over === day, [drag, day])
  const isRefused = useComputed(() => drag.isRefused(day), [drag, day])
  // The details of a task without a preview give the focus back to what stands for it.
  const isBack = useComputed(
    () => rows.slice(count).some(({ id }) => id === shown.focused),
    [shown, rows, count],
  )
  const isMoved = useComputed(
    () => rows.slice(count).some(({ id }) => id === notice.notice?.moved),
    [notice, rows, count],
  )
  useLayoutEffect(() => measure?.(cell.current!), [measure])
  useLayoutEffect(() => drag.takeFocus(cell.current, day, rows))
  return (
    <div
      ref={cell}
      role="cell"
      className="month-day"
      data-day={day}
      data-today={day === today || undefined}
      data-outside={outside || undefined}
      data-drop={day}
      data-over={isOver || undefined}
      data-refused={isRefused || undefined}
    >
      <div className="month-day-heading">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="month-date"
          aria-label={dayTasksLabel(day, today, rows.length)}
          aria-current={day === today ? 'date' : undefined}
          onClick={() => onOpen(day)}
        >
          {Number(day.slice(8))}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={addToDayLabel(day, today)}
          onClick={() => space.openForm(day)}
        >
          <Plus />
        </Button>
      </div>
      {rows.slice(0, count).map((row) => (
        <TaskPreview key={row.id} {...place} row={row} className="month-task" />
      ))}
      {hidden > 0 && (
        <button
          ref={isBack ? trigger : null}
          type="button"
          className="month-more"
          data-moved={isMoved || undefined}
          aria-label={`Ещё ${taskCountLabel(hidden)} на ${dayTitle(day, today)}`}
          onClick={() => onOpen(day)}
        >
          Ещё {hidden}
        </button>
      )}
    </div>
  )
})
