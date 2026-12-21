import { useEffect, useId, useState, type ReactNode, type Ref } from 'react'
import { useForm } from 'react-hook-form'
import { CalendarDays, Clock3 } from 'lucide-react'
import { parsePlannedTime, scheduleChipLabel } from '@steady/task-sync/task-row'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'

// Next to a docked inspector «Расписание» opens beside it; a narrower window shows a dialog.
const docked = '(width >= 1080px)'

function useDocked() {
  const [matches, setMatches] = useState(() => matchMedia(docked).matches)
  useEffect(() => {
    const media = matchMedia(docked)
    const update = () => setMatches(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return matches
}

type SchedulePickerProps = {
  /** The planned time as stored: «HH:MM». */
  time: string
  /** Saves the time; «Расписание» closes once it is saved and keeps the typed time otherwise. */
  onSave: (time: string) => Promise<boolean>
  onOpenChange: (open: boolean) => void
  open: boolean
  /** The save error, shown inside «Расписание» while it is open. */
  error: ReactNode
  chipRef?: Ref<HTMLButtonElement>
}

/** The schedule chip of the task details and «Расписание» with the planned time. */
export function SchedulePicker({
  time,
  onSave,
  open,
  onOpenChange,
  error,
  chipRef,
}: SchedulePickerProps) {
  const isDocked = useDocked()
  const heading = useId()
  const label = scheduleChipLabel(parsePlannedTime(time))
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
  const form = (title: ReactNode) => (
    <ScheduleForm
      title={title}
      time={time}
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
        align="start"
        sideOffset={8}
        collisionPadding={12}
        className="schedule-popover p-0"
      >
        {form(
          <h3 id={heading} className="schedule-heading">
            Расписание
          </h3>,
        )}
      </PopoverContent>
    </Popover>
  ) : (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{chip}</DialogTrigger>
      <DialogContent aria-describedby={undefined} className="schedule-popover gap-0 rounded-xl p-0">
        {form(<DialogTitle className="schedule-heading">Расписание</DialogTitle>)}
      </DialogContent>
    </Dialog>
  )
}

function ScheduleForm({
  title,
  time,
  error,
  onSave,
  onCancel,
}: {
  title: ReactNode
  time: string
  error: ReactNode
  onSave: (time: string) => Promise<void>
  onCancel: () => void
}) {
  // The form lives as long as «Расписание» is open: closing it drops the unsaved time.
  const { register, handleSubmit } = useForm({ defaultValues: { time } })
  const field = useId()
  return (
    <form onSubmit={handleSubmit(({ time }) => onSave(time))}>
      {title}
      <div className="schedule-row">
        <label htmlFor={field}>
          <Clock3 aria-hidden />
          Время
        </label>
        <Input
          id={field}
          type="time"
          required
          className="h-8 w-auto"
          {...register('time', { required: true })}
        />
      </div>
      {error && <div className="schedule-error">{error}</div>}
      <div className="schedule-footer">
        <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={onCancel}>
          Отмена
        </Button>
        <Button type="submit" size="sm">
          Готово
        </Button>
      </div>
    </form>
  )
}
