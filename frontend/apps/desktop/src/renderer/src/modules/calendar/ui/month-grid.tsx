import { useCallback, useState } from 'react'
import { flushSync } from 'react-dom'
import { Plus } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import {
  addToDayLabel,
  dayTasksLabel,
  dayTitle,
  monthOf,
  monthTitle,
} from '@steady/task-sync/calendar'
import { weekDays } from '@steady/task-sync/recurrence'
import { taskCountLabel } from '@steady/task-sync/task-list'
import type { TaskDesk } from '@/modules/tasks'
import type { TaskListItem } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { linesIn, previewsShown } from '../model/previews'
import type { TaskDrag } from '../model/task-drag'
import { TaskPreview } from './task-preview'

type MonthGridProps = {
  /** `YYYY-MM`, and the days of its grid. */
  month: string
  days: readonly string[]
  today: string
  itemsOf: (day: string) => readonly TaskListItem[]
  desk: TaskDesk
  drag: TaskDrag
  onOpenDay: (day: string) => void
}

/**
 * The month in whole weeks. It takes the height it is given, and a cell shows as many previews as fit it
 * with «Ещё N» for the others; the cells do not grow with their tasks.
 */
export function MonthGrid({ month, days, today, itemsOf, desk, drag, onOpenDay }: MonthGridProps) {
  const [lines, setLines] = useState(1)
  /** Watches the first day, which is as high as the others. */
  const measured = useCallback((cell: HTMLElement | null) => {
    if (!cell) return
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
              ref={day === days[0] ? measured : undefined}
              day={day}
              today={today}
              outside={monthOf(day) !== month}
              items={itemsOf(day)}
              lines={lines}
              desk={desk}
              drag={drag}
              onOpen={onOpenDay}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

type MonthDayProps = {
  ref: ((cell: HTMLElement | null) => (() => void) | undefined) | undefined
  day: string
  today: string
  /** Whether it is of the month before or after. */
  outside: boolean
  items: readonly TaskListItem[]
  /** How many lines fit under its number. */
  lines: number
  desk: TaskDesk
  drag: TaskDrag
  onOpen: (day: string) => void
}

const MonthDay = observer(function MonthDay({
  ref,
  day,
  today,
  outside,
  items,
  lines,
  desk,
  drag,
  onOpen,
}: MonthDayProps) {
  const shown = items.slice(0, previewsShown(items.length, lines))
  const hidden = items.slice(shown.length)
  const { selection, notice } = desk.space
  const moved = notice.notice?.moved
  // The details of a task without a preview give the focus back to what stands for it.
  const back = hidden.find(({ id }) => id === desk.focusRow)
  return (
    <div
      ref={ref}
      role="cell"
      className="month-day"
      data-day={day}
      data-today={day === today || undefined}
      data-outside={outside || undefined}
      data-drop={day}
      data-over={drag.over === day || undefined}
      data-refused={drag.isRefused(day) || undefined}
    >
      <div className="month-day-heading">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="month-date"
          aria-label={dayTasksLabel(day, today, items.length)}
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
          onClick={() => desk.space.openForm(day)}
        >
          <Plus />
        </Button>
      </div>
      {shown.map((item) => (
        <TaskPreview
          key={item.id}
          item={item}
          className="month-task"
          details={desk.detailsOf(item, true)}
          selected={desk.details.inDetails && item.id === selection.selectedId}
          data-moved={item.id === moved || undefined}
          {...drag.source(item)}
        />
      ))}
      {hidden.length > 0 && (
        <button
          ref={back ? desk.detailsOf(back, true).ref : undefined}
          type="button"
          className="month-more"
          data-moved={hidden.some(({ id }) => id === moved) || undefined}
          aria-label={`Ещё ${taskCountLabel(hidden.length)} на ${dayTitle(day, today)}`}
          onClick={() => onOpen(day)}
        >
          Ещё {hidden.length}
        </button>
      )}
    </div>
  )
})
