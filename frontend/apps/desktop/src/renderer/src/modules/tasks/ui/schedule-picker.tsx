import { useId, useSyncExternalStore, type ReactNode, type Ref } from 'react'
import { CalendarDays, Repeat2 } from 'lucide-react'
import { repeatLabel } from '@steady/task-sync/recurrence'
import { plannedFor, repeatName } from '@steady/task-sync/series'
import { scheduleChipLabel } from '@steady/task-sync/task-row'
import type { BasedOn, ScheduleRevisions, TaskOccurrence, TaskSchedule } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { ScheduleForm } from './schedule-form'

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
  schedule: TaskSchedule
  /** What the occurrence of a repeating task is of: then a new day moves it alone. */
  series?: TaskOccurrence['series']
  /** `TaskOccurrence.ended`: a one-off task that was the last one of a series. */
  ended?: TaskOccurrence['ended']
  /** Why the task takes no repeat; null when it does. */
  noRepeat: string | null
  /** The revisions of `schedule`; undefined until they are known, and for a task not created yet. */
  revisions?: ScheduleRevisions | undefined
  /** The current local day, which the planned day reads relative to. */
  today: string
  /**
   * Saves the schedule, `basedOn` the revisions `scheduleToApply` tells; «Расписание» closes once
   * it is saved and keeps what was chosen otherwise.
   */
  onSave: (schedule: TaskSchedule, basedOn: BasedOn) => Promise<boolean>
  onOpenChange: (open: boolean) => void
  open: boolean
  /** The save error, shown inside «Расписание» while it is open. */
  error: ReactNode
  chipRef?: Ref<HTMLButtonElement>
}

/** «Расписание» opens on the day in its grid, so the arrows work at once. */
function focusDay(event: Event) {
  const day = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(
    '[role=gridcell] [tabindex="0"]',
  )
  if (!day) return
  event.preventDefault()
  day.focus()
}

/**
 * The schedule chip of the details and the new task with «Расписание»: the day, the time and the
 * repeat of a task, chosen as a draft that «Готово» applies.
 */
export function SchedulePicker({
  schedule,
  series = null,
  ended = null,
  noRepeat,
  revisions,
  today,
  onSave,
  open,
  onOpenChange,
  error,
  chipRef,
}: SchedulePickerProps) {
  const isDocked = useDocked()
  const heading = useId()
  // A task not created yet tells the week it will be of.
  const planned = series ? { day: schedule.day, series } : plannedFor(schedule)
  const label = scheduleChipLabel(schedule.plannedTime, { ...planned, today })
  const repeats = series !== null || schedule.repeat != null
  const repeat = series
    ? repeatName({ series })
    : schedule.repeat && repeatLabel(schedule.repeat.kind)
  const chip = (
    <Button
      ref={chipRef}
      type="button"
      variant="secondary"
      size="sm"
      className="w-fit min-w-0 gap-2 text-xs"
      aria-label={['Расписание: ' + label, repeat].filter(Boolean).join(', ')}
    >
      <CalendarDays />
      <span className="truncate">{label}</span>
      {repeats && <Repeat2 className="size-3.5 text-muted-foreground" />}
    </Button>
  )
  const form = (title: ReactNode) => (
    <ScheduleForm
      title={title}
      current={{ schedule, series, ended }}
      noRepeat={noRepeat}
      revisions={revisions}
      today={today}
      error={error}
      onSave={onSave}
      onClose={() => onOpenChange(false)}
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
        sticky="always"
        onOpenAutoFocus={focusDay}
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
        onOpenAutoFocus={focusDay}
        className="schedule-popover schedule-dialog gap-0 rounded-md p-0"
      >
        {form(<DialogTitle>Расписание</DialogTitle>)}
      </DialogContent>
    </Dialog>
  )
}
