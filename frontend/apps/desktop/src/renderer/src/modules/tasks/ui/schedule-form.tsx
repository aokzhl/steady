import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Check, ChevronDown, Clock3, Copy, Repeat2, X } from 'lucide-react'
import { repeatLabel } from '@steady/task-sync/recurrence'
import { givenDayLabel, isGiven, repeatOf } from '@steady/task-sync/series'
import { localDay } from '@steady/task-sync/task-list'
import { formatPlannedTime, parsePlannedTime } from '@steady/task-sync/task-row'
import {
  chooseDay,
  chooseRepeat,
  chooseTime,
  draftOver,
  isOutsideWeek,
  openedOver,
  openSchedule,
  readDay,
  sameSchedule,
  schedulePresets,
  seriesNotes,
  scheduleToApply,
  timePresets,
  toggleWeekDay,
  typeDay,
  typedDay,
  withRevisions,
  type OpenedSchedule,
  type ScheduleNote,
  type ScheduleDraft,
} from '@steady/task-sync/task-schedule'
import type { BasedOn, ScheduleRevisions, TaskOccurrence, TaskSchedule } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Calendar } from '@/shared/ui/calendar'
import { Input } from '@/shared/ui/input'
import { RepeatOptions } from './repeat-options'

type ScheduleFormProps = {
  title: ReactNode
  /** The schedule as it is now, with what an occurrence of a series is of, or was once it ended. */
  current: { schedule: TaskSchedule } & Pick<TaskOccurrence, 'series' | 'ended'>
  /** Why the task takes no repeat; null when it does. */
  noRepeat: string | null
  revisions: ScheduleRevisions | undefined
  today: string
  error: ReactNode
  onSave: (schedule: TaskSchedule, basedOn: BasedOn) => Promise<boolean>
  onClose: () => void
}

const timeLabel = (minutes: number | null) =>
  minutes === null ? 'Не задано' : formatPlannedTime(minutes)

/** Local midnight of `YYYY-MM-DD`, as the calendar takes a day. */
function dateOf(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year!, month! - 1, date)
}

/**
 * The draft of «Расписание». It lives as long as «Расписание» is open: only «Готово» applies it. What
 * arrives from another device meanwhile does not change what the user chose, see `draftOver`.
 */
export function ScheduleForm({
  title,
  current,
  noRepeat,
  revisions,
  today,
  error,
  onSave,
  onClose,
}: ScheduleFormProps) {
  const { schedule } = current
  const series = current.series ?? null
  const [opened, setOpened] = useState<OpenedSchedule>({ schedule, revisions, series })
  const known = withRevisions(opened, schedule, revisions)
  if (known !== opened) setOpened(known)
  const [kept, setKept] = useState(() => openSchedule(schedule, today, series))
  const draft = draftOver(kept, opened, current)
  const over = openedOver(kept, opened, { ...current, revisions })
  /** Keeps the draft with what the user saw as they changed it. */
  function setDraft(next: ScheduleDraft) {
    setOpened(over)
    setKept(next)
  }
  const { typed, problem } = draft
  const { day, plannedTime, repeat = null } = draft.schedule
  const [panel, setPanel] = useState<'time' | 'repeat' | null>(null)
  /** How many times a day outside the week was asked for: a screen reader hears each of them. */
  const [refusals, setRefusals] = useState(0)
  const timeField = useRef<HTMLInputElement>(null)
  const dayField = useRef<HTMLInputElement>(null)
  const id = useId()
  const notes = series && seriesNotes({ series, problem }, draft.schedule, over.schedule, today)
  /** The day is outside the week of the occurrence, which the note under the month tells. */
  const isOutside = notes?.day.state === 'wrong'
  /** The field has a text to correct; after a day pressed in the month it has the one still chosen. */
  const wrongText = problem !== null && typed !== typedDay(day)
  /** What a screen reader hears of a note: only what a choice changes, and a refusal each time. */
  const told = ({ text, state }: ScheduleNote) =>
    state === 'told' ? '' : text + (state === 'wrong' && refusals % 2 === 0 ? '\u00a0' : '')
  // A repeat of a later version has no name here.
  const repeatValue =
    repeat || !series || repeatOf({ series }) ? repeatLabel(repeat?.kind ?? null) : null

  /** Takes `next`; a half typed time, which only its field has, goes away with a time taken away. */
  function take(next: ScheduleDraft) {
    if (next.schedule.plannedTime === null && timeField.current) timeField.current.value = ''
    setDraft(next)
  }
  /** Takes a day from the presets or the month; one outside the week only tells why. */
  function choose(day: string) {
    if (isOutsideWeek(day, draft)) setRefusals(refusals + 1)
    take(chooseDay(draft, day))
  }
  /** The schedule with the typed day; null if that is not a day it takes, which the draft tells. */
  function read() {
    const next = readDay(draft, today)
    setDraft(next)
    return next.problem === null ? next.schedule : null
  }
  async function apply() {
    const chosen = read()
    if (!chosen) return
    // Nothing to apply, also over what another device changed meanwhile.
    if (sameSchedule(chosen, series || current.ended ? schedule : opened.schedule)) return onClose()
    const applied = scheduleToApply(chosen, over, current)
    if (await onSave(applied.schedule, applied.basedOn)) onClose()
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
            {/* A day of a series always has a date, a week gives up its day (Q8 (#136)). */}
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
            {series?.period === 'week' && day !== null && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-muted-foreground"
                onClick={() => {
                  take(chooseDay(draft, null))
                  // The button goes away with the day.
                  dayField.current?.focus()
                }}
              >
                Убрать день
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
                aria-disabled={isOutsideWeek(preset.day, draft) || undefined}
                className="aria-disabled:opacity-50"
                onClick={() => choose(preset.day)}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <div className="schedule-manual">
            <Input
              ref={dayField}
              aria-label="Дата вручную"
              placeholder="ДД.ММ.ГГГГ"
              autoComplete="off"
              aria-invalid={wrongText || undefined}
              aria-describedby={wrongText ? id : undefined}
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
            {problem && !isOutside && (
              <p id={id} role="alert">
                {problem}
              </p>
            )}
          </div>
          <Calendar
            className="schedule-calendar"
            selected={day === null ? undefined : dateOf(day)}
            onSelect={(date) => choose(localDay(date))}
            today={dateOf(today)}
            month={dateOf(draft.month)}
            onMonthChange={(month) => setDraft({ ...draft, month: localDay(month) })}
            marked={{
              has: (date) => isGiven(localDay(date), { series }, draft.schedule),
              label: givenDayLabel,
            }}
            within={
              series?.period === 'week'
                ? (date) => !isOutsideWeek(localDay(date), draft)
                : undefined
            }
          />
          {notes && (
            <div className="schedule-note">
              <p id={isOutside ? id : undefined} data-state={notes.day.state}>
                {notes.day.text}
              </p>
              <p data-state={notes.rule.state}>{notes.rule.text}</p>
              {/* Their words may stay the same as something is chosen, which a status would not tell. */}
              <div className="sr-only">
                <p role="status">{told(notes.day)}</p>
                <p role="status">{told(notes.rule)}</p>
              </div>
            </div>
          )}
          <div className="schedule-controls">
            <Option
              icon={<Clock3 />}
              name="Время"
              value={timeLabel(plannedTime)}
              expanded={panel === 'time'}
              onToggle={() => setPanel(panel === 'time' ? null : 'time')}
            />
            <Option
              icon={<Repeat2 />}
              name="Повтор"
              value={repeatValue}
              expanded={panel === 'repeat'}
              onToggle={() => setPanel(panel === 'repeat' ? null : 'repeat')}
            />
          </div>
        </div>
        {panel === 'repeat' && (
          <RepeatOptions
            repeat={repeat}
            onKind={(kind) => take(chooseRepeat(draft, kind, today))}
            onWeekDay={(weekDay) => take(toggleWeekDay(draft, weekDay))}
            problem={noRepeat}
          />
        )}
        {panel === 'time' && (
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

/** A row under the grid with what is chosen, which opens its options. */
function Option({
  icon,
  name,
  value,
  expanded,
  onToggle,
}: {
  icon: ReactNode
  name: string
  /** Null when this version cannot name it. */
  value: string | null
  expanded: boolean
  onToggle: () => void
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="w-full justify-start"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      {icon} {name}
      <span className="ml-auto truncate text-xs text-muted-foreground">{value}</span>
      <ChevronDown className="size-3.5 text-muted-foreground" />
    </Button>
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
