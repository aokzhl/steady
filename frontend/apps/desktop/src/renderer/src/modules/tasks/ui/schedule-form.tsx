import { useId, useState, type FocusEvent, type FormEvent, type ReactNode } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Check, ChevronDown, Clock3, Copy, X } from 'lucide-react'
import { localDay } from '@steady/task-sync/task-list'
import { formatPlannedTime, parsePlannedTime } from '@steady/task-sync/task-row'
import {
  dayProblem,
  enteredDay,
  schedulePresets,
  timePresets,
  typedDay,
  withDay,
  withTime,
} from '@steady/task-sync/task-schedule'
import type { TaskSchedule } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Calendar } from '@/shared/ui/calendar'
import { Input } from '@/shared/ui/input'

type ScheduleFormProps = {
  title: ReactNode
  schedule: TaskSchedule
  revision: number | undefined
  today: string
  error: ReactNode
  onSave: (schedule: TaskSchedule, basedOn: number | undefined) => Promise<boolean>
  onClose: () => void
}

/** Local midnight of `YYYY-MM-DD`, as the calendar takes a day. */
function dateOf(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year!, month! - 1, date)
}

const timeText = (minutes: number | null) => (minutes === null ? '' : formatPlannedTime(minutes))

/**
 * The draft of «Расписание». It lives as long as «Расписание» is open: only «Готово» applies it, and
 * a schedule that arrives from another device meanwhile does not change it.
 */
export function ScheduleForm({
  title,
  schedule,
  revision,
  today,
  error,
  onSave,
  onClose,
}: ScheduleFormProps) {
  const [opened] = useState({ schedule, revision })
  const form = useForm({
    defaultValues: {
      day: schedule.day,
      typed: typedDay(schedule.day),
      time: timeText(schedule.plannedTime),
    },
  })
  const { register, handleSubmit, setValue, getValues, setError, clearErrors, formState } = form
  const { day, time } = useWatch({ control: form.control, compute: (values) => values })
  const problem = formState.errors.typed?.message
  const [month, setMonth] = useState(() => dateOf(schedule.day ?? today))
  const [timing, setTiming] = useState(false)
  const id = useId()

  const chosen = (): TaskSchedule => ({
    day: getValues('day'),
    plannedTime: parsePlannedTime(getValues('time')),
  })
  function chooseDay(next: string | null) {
    setValue('day', next)
    setValue('typed', typedDay(next))
    clearErrors('typed')
    if (withDay(chosen(), next).plannedTime === null) setValue('time', '')
    if (next !== null) setMonth(dateOf(next))
  }
  /** Follows a chosen time: without a date it takes one. */
  function chooseTime(minutes: number | null) {
    const next = withTime(chosen(), minutes, today)
    // A typed day that is not read yet stays as it is.
    if (next.day !== getValues('day') && takeTyped() && getValues('day') === null)
      chooseDay(next.day)
    // A time being typed is empty until it is whole.
    if (minutes !== chosen().plannedTime) setValue('time', timeText(minutes))
  }
  /** Reads the typed day into the draft; false for one that is not a day, which it tells. */
  function takeTyped() {
    const typed = getValues('typed')
    if (typed === typedDay(getValues('day'))) return true
    const entered = enteredDay(typed, today)
    if (entered === null) {
      setError('typed', { message: dayProblem })
      return false
    }
    chooseDay(entered)
    return true
  }
  async function apply() {
    if (!takeTyped()) return
    const next = chosen()
    const { day, plannedTime } = opened.schedule
    // Nothing to apply, also over what another device changed meanwhile.
    if (next.day === day && next.plannedTime === plannedTime) return onClose()
    if (await onSave(next, opened.revision)) onClose()
  }

  return (
    <form
      className="schedule-form"
      data-options={timing || undefined}
      onSubmit={(event: FormEvent) => {
        // «Расписание» opens over «Новая задача»: React would submit that form with this one.
        event.stopPropagation()
        void handleSubmit(apply)(event)
      }}
    >
      <div className="schedule-scroll">
        <div className="schedule-main">
          <div className="schedule-heading">
            {title}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Убрать дату"
              title="Убрать дату"
              // It keeps the focus after it took the date away.
              aria-disabled={day === null || undefined}
              className="aria-disabled:opacity-50"
              onClick={() => chooseDay(null)}
            >
              <X />
            </Button>
          </div>
          <div className="schedule-shortcuts">
            {schedulePresets(today).map((preset) => (
              <Button
                key={preset.label}
                type="button"
                variant={preset.day === day ? 'secondary' : 'ghost'}
                size="xs"
                aria-pressed={preset.day === day}
                onClick={() => chooseDay(preset.day)}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <div className="schedule-manual">
            <Input
              aria-label="Дата вручную"
              placeholder="ДД.ММ.ГГГГ"
              autoComplete="off"
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? id : undefined}
              onKeyDown={(event) => {
                // Tab leaves with the day read. A click does not wait for it: the grid would move
                // under the pointer.
                if (event.key === 'Tab') takeTyped()
                // Enter takes a typed day first; with nothing to read it is «Готово».
                if (event.key !== 'Enter' || getValues('typed') === typedDay(day)) return
                event.preventDefault()
                takeTyped()
              }}
              {...register('typed', {
                onChange: () => clearErrors('typed'),
                onBlur: (event: FocusEvent) => {
                  if (event.relatedTarget === null) takeTyped()
                },
              })}
            />
            {problem && (
              <p id={id} role="alert">
                {problem}
              </p>
            )}
          </div>
          <Calendar
            className="schedule-calendar"
            selected={day === null ? undefined : dateOf(day)}
            onSelect={(date) => chooseDay(localDay(date))}
            today={dateOf(today)}
            month={month}
            onMonthChange={setMonth}
          />
          <div className="schedule-controls">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-start"
              aria-expanded={timing}
              onClick={() => setTiming(!timing)}
            >
              <Clock3 /> Время
              <span className="ml-auto text-xs text-muted-foreground">{time || 'Не задано'}</span>
              <ChevronDown className="size-3.5 text-muted-foreground" />
            </Button>
          </div>
        </div>
        {timing && (
          <section className="schedule-options" aria-label="Настройка времени">
            <h4>Время</h4>
            <div className="flex items-center gap-2">
              <Input
                type="time"
                aria-label="Плановое время"
                className="min-w-0 flex-1"
                {...register('time', {
                  onChange: () => chooseTime(chosen().plannedTime),
                })}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-disabled={time === '' || undefined}
                className="aria-disabled:opacity-50"
                onClick={() => setValue('time', '')}
              >
                Убрать время
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {timePresets.map((minutes) => (
                <Button
                  key={minutes}
                  type="button"
                  variant={timeText(minutes) === time ? 'default' : 'secondary'}
                  size="xs"
                  aria-pressed={timeText(minutes) === time}
                  onClick={() => chooseTime(minutes)}
                >
                  {timeText(minutes)}
                </Button>
              ))}
            </div>
          </section>
        )}
      </div>
      {error && <div className="schedule-error">{error}</div>}
      <div className="schedule-footer">
        <CopyDay day={day} read={() => (takeTyped() ? getValues('day') : null)} />
        <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={onClose}>
          Отмена
        </Button>
        <Button type="submit" size="sm">
          Готово
        </Button>
      </div>
    </form>
  )
}

/** «Скопировать дату»: puts the chosen day into the clipboard as the field reads it back. */
function CopyDay({ day, read }: { day: string | null; read: () => string | null }) {
  const [copied, setCopied] = useState<{ day: string | null; failed: boolean } | null>(null)
  const done = copied !== null && copied.day === day
  const label = !done
    ? 'Скопировать дату'
    : copied.failed
      ? 'Не удалось скопировать дату'
      : 'Дата скопирована'
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        title={label}
        disabled={day === null}
        onClick={async () => {
          // With the day typed just now.
          const chosen = read()
          if (chosen === null) return
          const failed = await navigator.clipboard.writeText(chosen).then(
            () => false,
            () => true,
          )
          setCopied({ day: chosen, failed })
        }}
      >
        {done && !copied.failed ? <Check /> : <Copy />}
      </Button>
      <span role="status" className={done && copied.failed ? 'text-xs' : 'sr-only'}>
        {done ? label : ''}
      </span>
    </>
  )
}
