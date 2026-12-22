import {
  useId,
  useRef,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { CalendarDays, ChevronDown, Clock3, X } from 'lucide-react'
import { formatPlannedTime, parsePlannedTime, scheduleChipLabel } from '@steady/task-sync/task-row'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'

// Next to a docked inspector «Расписание» opens beside it; a narrower window shows a dialog.
const docked = '(width >= 1080px)'

function subscribeDocked(update: () => void) {
  const media = matchMedia(docked)
  media.addEventListener('change', update)
  return () => media.removeEventListener('change', update)
}

/**
 * Whether the window is wide enough for a docked inspector, read on every render. The `change`
 * event arrives only with the next frame after a resize: a render before it, such as opening the
 * details, must already use the new layout. Otherwise the chip changes from the popover's trigger
 * to the dialog's one after it took the focus, and the focus is lost with the old element.
 */
function useDocked() {
  return useSyncExternalStore(subscribeDocked, () => matchMedia(docked).matches)
}

type SchedulePickerProps = {
  /** The planned day, `YYYY-MM-DD`, or null without a date. */
  day: string | null
  /** The current local day, which the planned day reads relative to. */
  today: string
  /** The planned time in minutes since midnight; null without a time. */
  minutes: number | null
  /**
   * Saves the time, null to remove it; «Расписание» closes once it is saved and keeps the typed
   * time otherwise.
   */
  onSave: (minutes: number | null) => Promise<boolean>
  onOpenChange: (open: boolean) => void
  open: boolean
  /** The save error, shown inside «Расписание» while it is open. */
  error: ReactNode
  chipRef?: Ref<HTMLButtonElement>
}

/** The schedule chip of the task details and «Расписание» with the planned time. */
export function SchedulePicker({
  day,
  today,
  minutes,
  onSave,
  open,
  onOpenChange,
  error,
  chipRef,
}: SchedulePickerProps) {
  const isDocked = useDocked()
  const heading = useId()
  const label = scheduleChipLabel(minutes, { day, today })
  const chip = (
    <Button
      ref={chipRef}
      type="button"
      variant="secondary"
      size="sm"
      className="w-fit min-w-0 gap-2 text-xs"
      aria-label={'Расписание: ' + label}
    >
      <CalendarDays />
      <span className="truncate">{label}</span>
    </Button>
  )
  // «Расписание» opens with the focus in its time field, past the close button before it.
  const fieldRef = useRef<HTMLInputElement>(null)
  const focusTime = (event: Event) => {
    // A task without a date takes no time: its field is off and the focus goes to closing.
    if (day === null) return
    event.preventDefault()
    fieldRef.current?.focus()
  }
  const form = (title: ReactNode) => (
    <ScheduleForm
      title={title}
      time={minutes === null ? '' : formatPlannedTime(minutes)}
      fieldRef={fieldRef}
      undated={day === null}
      error={error}
      onSave={async (value) => {
        if (await onSave(value)) onOpenChange(false)
      }}
      onCancel={() => onOpenChange(false)}
    />
  )
  return isDocked ? (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{chip}</PopoverTrigger>
      <PopoverContent
        aria-labelledby={heading}
        side="left"
        sideOffset={8}
        collisionPadding={12}
        onOpenAutoFocus={focusTime}
        className="schedule-popover p-0"
      >
        {form(<h3 id={heading}>Расписание</h3>)}
      </PopoverContent>
    </Popover>
  ) : (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{chip}</DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={focusTime}
        className="schedule-popover gap-0 rounded-md p-0"
      >
        {form(<DialogTitle>Расписание</DialogTitle>)}
      </DialogContent>
    </Dialog>
  )
}

function ScheduleForm({
  title,
  time,
  fieldRef,
  undated,
  error,
  onSave,
  onCancel,
}: {
  title: ReactNode
  /** «HH:MM», or empty without a time. */
  time: string
  fieldRef: RefObject<HTMLInputElement | null>
  /**
   * Whether the task has no date: a time needs a day, and choosing the day comes with #139, so
   * the time is off.
   */
  undated: boolean
  error: ReactNode
  onSave: (minutes: number | null) => Promise<void>
  onCancel: () => void
}) {
  // The form lives as long as «Расписание» is open: closing it drops the unsaved time.
  const { register, handleSubmit, setValue, control } = useForm({ defaultValues: { time } })
  const id = useId()
  const note = useId()
  const { ref, ...timeField } = register('time', {
    // An empty field saves no time.
    validate: (value) => value === '' || parsePlannedTime(value) !== null,
  })
  const hasTime = useWatch({ control, name: 'time' }) !== ''
  return (
    <form
      onSubmit={(event) => {
        // «Расписание» opens over «Новая задача»: React would submit that form with this one.
        event.stopPropagation()
        void handleSubmit(({ time }) => onSave(time === '' ? null : parsePlannedTime(time)))(event)
      }}
    >
      <div className="schedule-heading">
        {title}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Закрыть"
          onClick={onCancel}
        >
          <X />
        </Button>
      </div>
      <div className="schedule-controls">
        {/* A quiet row as in the design: its label stretches to the time field at its end. */}
        <div className="schedule-time">
          <label htmlFor={id}>
            <Clock3 aria-hidden />
            Время
          </label>
          <input
            id={id}
            type="time"
            disabled={undated}
            aria-describedby={undated ? note : undefined}
            ref={(element) => {
              ref(element)
              fieldRef.current = element
            }}
            {...timeField}
          />
          <ChevronDown aria-hidden />
        </div>
        {undated && (
          <p id={note} className="schedule-note">
            Время можно задать только задаче с датой.
          </p>
        )}
      </div>
      {error && <div className="schedule-error">{error}</div>}
      <div className="schedule-footer">
        {/* Removing the time empties the field; «Готово» saves it. */}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 text-muted-foreground"
          disabled={!hasTime || undated}
          onClick={() => setValue('time', '', { shouldDirty: true })}
        >
          Убрать время
        </Button>
        <Button type="button" variant="ghost" size="sm" className="ml-auto h-7" onClick={onCancel}>
          Отмена
        </Button>
        <Button type="submit" size="sm" className="h-7" disabled={undated}>
          Готово
        </Button>
      </div>
    </form>
  )
}
