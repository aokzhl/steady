import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Check, ChevronDown, Clock3, Copy, Repeat2, X } from 'lucide-react'
import { repeatLabel, sameRepeat } from '@steady/task-sync/recurrence'
import { isGiven } from '@steady/task-sync/series'
import { localDay } from '@steady/task-sync/task-list'
import { formatPlannedTime, parsePlannedTime } from '@steady/task-sync/task-row'
import {
  chooseDay,
  chooseRepeat,
  chooseTime,
  openSchedule,
  readDay,
  sameSchedule,
  schedulePresets,
  timePresets,
  toggleWeekDay,
  typeDay,
  typedDay,
  withRevision,
  type ScheduleDraft,
} from '@steady/task-sync/task-schedule'
import type { TaskOccurrence, TaskSchedule } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Calendar } from '@/shared/ui/calendar'
import { Input } from '@/shared/ui/input'
import { RepeatOptions } from './repeat-options'

type ScheduleFormProps = {
  title: ReactNode
  schedule: TaskSchedule
  /** What the occurrence of a repeating task is of: then a new day moves it alone. */
  series: TaskOccurrence['series']
  /** Why the task takes no repeat; null when it does. */
  noRepeat: string | null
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

/**
 * The draft of «Расписание». It lives as long as «Расписание» is open: only «Готово» applies it, and
 * a schedule that arrives from another device meanwhile does not change it.
 */
export function ScheduleForm({
  title,
  schedule,
  series = null,
  noRepeat,
  revision,
  today,
  error,
  onSave,
  onClose,
}: ScheduleFormProps) {
  const [opened, setOpened] = useState({ schedule, revision })
  const known = withRevision(opened, schedule, revision)
  if (known !== opened) setOpened(known)
  const [draft, setDraft] = useState(() => openSchedule(schedule, today))
  const { typed, problem } = draft
  const { day, plannedTime, repeat = null } = draft.schedule
  const [panel, setPanel] = useState<'time' | 'repeat' | null>(null)
  const timeField = useRef<HTMLInputElement>(null)
  const id = useId()

  /** Takes `next`; a half typed time, which only its field has, goes away with a time taken away. */
  function take(next: ScheduleDraft) {
    if (next.schedule.plannedTime === null && timeField.current) timeField.current.value = ''
    setDraft(next)
  }
  /** The schedule with the typed day; null if that is not a day, which the draft tells. */
  function read() {
    const next = readDay(draft, today)
    setDraft(next)
    return next.problem === null ? next.schedule : null
  }
  async function apply() {
    const chosen = read()
    if (!chosen) return
    // Nothing to apply, also over what another device changed meanwhile.
    const before = opened.schedule
    if (sameSchedule(chosen, before)) return onClose()
    // Another device may have made the task repeat meanwhile: what the user left as it was is not a
    // choice against that.
    const wanted = {
      day: chosen.day,
      plannedTime:
        chosen.plannedTime === before.plannedTime && series
          ? schedule.plannedTime
          : chosen.plannedTime,
      repeat: sameRepeat(chosen.repeat ?? null, before.repeat ?? null)
        ? (schedule.repeat ?? null)
        : (chosen.repeat ?? null),
    }
    if (await onSave(wanted, opened.revision)) onClose()
  }

  return (
    <form
      className="schedule-form"
      data-options={panel !== null || undefined}
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        // «Расписание» opens over «Новая задача»: React would submit that form with this one.
        event.stopPropagation()
        void apply()
      }}
    >
      <div className="schedule-scroll">
        <div className="schedule-main">
          <div className="schedule-heading">
            {title}
            {/* A day of a series always has a date (Q8 (#136)). */}
            {!series && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Убрать дату"
                title="Убрать дату"
                // It keeps the focus after it took the date away.
                aria-disabled={day === null || undefined}
                className="aria-disabled:opacity-50"
                onClick={() => take(chooseDay(draft, null))}
              >
                <X />
              </Button>
            )}
          </div>
          <div className="schedule-shortcuts">
            {schedulePresets(today).map((preset) => (
              <Button
                key={preset.label}
                type="button"
                variant={preset.day === day ? 'secondary' : 'ghost'}
                size="xs"
                aria-pressed={preset.day === day}
                onClick={() => take(chooseDay(draft, preset.day))}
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
              value={typed}
              onChange={(event) => setDraft(typeDay(draft, event.target.value))}
              onBlur={(event) => {
                if (event.relatedTarget === null) read()
              }}
              onKeyDown={(event) => {
                // Tab leaves with the day read. A click does not wait for it: the grid would move
                // under the pointer.
                if (event.key === 'Tab') read()
                // Enter takes a typed day first; with nothing to read it is «Готово».
                if (event.key !== 'Enter' || typed === typedDay(day)) return
                event.preventDefault()
                read()
              }}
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
            onSelect={(date) => take(chooseDay(draft, localDay(date)))}
            today={dateOf(today)}
            month={dateOf(draft.month)}
            onMonthChange={(month) => setDraft({ ...draft, month: localDay(month) })}
            marked={{
              has: (date) => isGiven(localDay(date), { series }, draft.schedule),
              label: 'по повтору',
            }}
          />
          {series && (
            <div className="schedule-note">
              <p role="status" data-active={day !== schedule.day || undefined}>
                {day === schedule.day
                  ? 'Новый день перенесёт только это выполнение'
                  : 'Перенесёт только это выполнение'}
              </p>
              <p>Время и повтор серии пока изменить нельзя</p>
            </div>
          )}
          <div className="schedule-controls">
            <Option
              icon={<Clock3 />}
              name="Время"
              value={plannedTime === null ? 'Не задано' : formatPlannedTime(plannedTime)}
              expanded={panel === 'time'}
              onToggle={series ? null : () => setPanel(panel === 'time' ? null : 'time')}
            />
            <Option
              icon={<Repeat2 />}
              name="Повтор"
              value={repeatLabel(repeat?.kind ?? null)}
              expanded={panel === 'repeat'}
              onToggle={series ? null : () => setPanel(panel === 'repeat' ? null : 'repeat')}
            />
          </div>
        </div>
        {panel === 'repeat' && !series && (
          <RepeatOptions
            repeat={repeat}
            onKind={(kind) => take(chooseRepeat(draft, kind, today))}
            onWeekDay={(weekDay) => take(toggleWeekDay(draft, weekDay))}
            problem={noRepeat}
          />
        )}
        {panel === 'time' && !series && (
          <section className="schedule-options" aria-label="Настройка времени">
            <h4>Время</h4>
            <div className="flex items-center gap-2">
              <Input
                type="time"
                aria-label="Плановое время"
                className="min-w-0 flex-1"
                ref={timeField}
                value={plannedTime === null ? '' : formatPlannedTime(plannedTime)}
                onChange={(event) => {
                  // A half typed time is empty until it is whole.
                  const minutes = parsePlannedTime(event.target.value)
                  if (minutes !== plannedTime) setDraft(chooseTime(draft, minutes, today))
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-disabled={plannedTime === null || undefined}
                className="aria-disabled:opacity-50"
                onClick={() => take(chooseTime(draft, null, today))}
              >
                Убрать время
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {timePresets.map((minutes) => (
                <Button
                  key={minutes}
                  type="button"
                  variant={minutes === plannedTime ? 'default' : 'secondary'}
                  size="xs"
                  aria-pressed={minutes === plannedTime}
                  onClick={() => take(chooseTime(draft, minutes, today))}
                >
                  {formatPlannedTime(minutes)}
                </Button>
              ))}
            </div>
          </section>
        )}
      </div>
      {error && <div className="schedule-error">{error}</div>}
      <div className="schedule-footer">
        <CopyDay day={day} read={() => read()?.day ?? null} />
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

/**
 * A row under the grid with what is chosen, which opens its options; without `onToggle` it only tells
 * the value.
 */
function Option({
  icon,
  name,
  value,
  expanded,
  onToggle,
}: {
  icon: ReactNode
  name: string
  value: string
  expanded: boolean
  onToggle: (() => void) | null
}) {
  const content = (
    <>
      {icon} {name}
      <span className="ml-auto truncate text-xs text-muted-foreground">{value}</span>
    </>
  )
  return onToggle ? (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="w-full justify-start"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      {content}
      <ChevronDown className="size-3.5 text-muted-foreground" />
    </Button>
  ) : (
    <p className="schedule-fixed text-sm font-medium">{content}</p>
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
