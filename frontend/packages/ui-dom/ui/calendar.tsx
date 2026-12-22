import { useEffect, useRef, type ComponentProps } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { DayPicker, type DayButton } from 'react-day-picker'
import { ru } from 'react-day-picker/locale/ru'
import { cn } from '../lib/utils'
import { Button, buttonVariants } from './button'

type CalendarProps = {
  /** The chosen day, at local midnight; undefined without one. */
  selected: Date | undefined
  onSelect: (day: Date) => void
  today: Date
  /** The month in view. */
  month: Date
  onMonthChange: (month: Date) => void
  className?: string
}

const step = cn(
  buttonVariants({ variant: 'ghost' }),
  'size-(--cell-size) p-0 select-none aria-disabled:opacity-50',
)

/**
 * A month to choose one day from: six weeks from Monday, the arrows and Page Up and Page Down move
 * by its days. Today is bold and underlined and the chosen day filled, so neither is told by its
 * colour alone.
 */
export function Calendar({
  selected,
  onSelect,
  today,
  month,
  onMonthChange,
  className,
}: CalendarProps) {
  return (
    <DayPicker
      mode="single"
      required
      locale={ru}
      weekStartsOn={1}
      fixedWeeks
      showOutsideDays
      today={today}
      selected={selected}
      onSelect={onSelect}
      month={month}
      onMonthChange={onMonthChange}
      data-slot="calendar"
      className={cn('p-3 [--cell-size:--spacing(8)]', className)}
      classNames={{
        root: 'w-full',
        months: 'relative flex flex-col',
        month: 'flex w-full flex-col gap-1',
        nav: 'absolute inset-x-0 top-0 flex w-full items-center justify-between gap-1',
        button_previous: step,
        button_next: step,
        month_caption:
          'flex h-(--cell-size) w-full items-center justify-center px-(--cell-size) text-sm font-medium select-none',
        month_grid: 'w-full border-collapse',
        weekdays: 'flex',
        weekday: 'flex-1 rounded-md text-[0.8rem] font-normal text-muted-foreground select-none',
        week: 'mt-0.5 flex w-full',
        day: 'group/day relative h-(--cell-size) w-full p-0 text-center select-none',
        outside: 'text-muted-foreground',
        today: 'font-bold',
      }}
      components={{ Chevron, DayButton: Day }}
    />
  )
}

function Chevron({ orientation }: { orientation?: string }) {
  return orientation === 'left' ? (
    <ChevronLeft className="size-4" />
  ) : (
    <ChevronRight className="size-4" />
  )
}

function Day({ day: _day, modifiers, className, ...props }: ComponentProps<typeof DayButton>) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (modifiers.focused) button.current?.focus()
  }, [modifiers.focused])
  return (
    <Button
      ref={button}
      variant="ghost"
      size="icon"
      data-selected={modifiers.selected || undefined}
      className={cn(
        'h-full w-full min-w-0 rounded-md leading-none font-[inherit] data-selected:bg-primary data-selected:text-primary-foreground data-selected:hover:bg-primary/90 dark:data-selected:hover:bg-primary/90',
        modifiers.today && 'underline decoration-2 underline-offset-4',
        className,
      )}
      {...props}
    />
  )
}
