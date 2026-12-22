import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, LayoutGrid, PanelRight } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { SchedulePicker } from './schedule-picker'
import { TimeToolsMenu } from './time-tools-menu'

type TaskDetailsProps = {
  title: string
  /** The planned day, `YYYY-MM-DD`, or null without a date. */
  day: string | null
  /** The current local day, which the planned day reads relative to. */
  today: string
  /** The planned time in minutes since midnight; null without a time. */
  minutes: number | null
  completed: boolean
  /** Until the user can choose between the local and Focus's completion, it stays. */
  completionLocked?: boolean
  /** Whether the user works in the details; below 1080 px they show only then. */
  open: boolean
  /** Each new request moves the focus to the schedule chip once. */
  focusRequest: number
  /** Whether the chip takes the focus for a request, which it takes only once. */
  takeFocus: (request: number) => boolean
  /** The save error; it shows in «Расписание» while that is open, else here once open. */
  saveError: ReactNode
  saveTime: (minutes: number | null) => Promise<boolean>
  setCompleted: (completed: boolean) => void
  /** The focus entered the details, by the row or directly. */
  onEnter: () => void
  /** The focus went elsewhere without leaving the details. */
  onExit: () => void
  /** Escape or «Назад»: the focus goes back to the row. */
  onLeave: () => void
}

function InspectorCaption() {
  return (
    <span className="inspector-caption">
      <PanelRight aria-hidden /> Детали
    </span>
  )
}

/**
 * The inspector without a task: it keeps its place in a wide window, and with `choose`, in an
 * empty list, says what it is for.
 */
export function NoDetails({ choose = false }: { choose?: boolean }) {
  return (
    <aside data-inspector="" aria-label="Детали задачи" className="today-inspector">
      <div className="inspector-label">
        <InspectorCaption />
      </div>
      {choose && (
        <div className="empty-state">
          <LayoutGrid aria-hidden />
          <h2>Выберите задачу</h2>
        </div>
      )}
    </aside>
  )
}

/**
 * The inspector of the selected task, guest or account: always docked beside the list in a wide
 * window, in place of the list below 1080 px while open.
 */
export function TaskDetails({
  title,
  day,
  today,
  minutes,
  completed,
  completionLocked = false,
  open,
  focusRequest,
  takeFocus,
  saveError,
  saveTime,
  setCompleted,
  onEnter,
  onExit,
  onLeave,
}: TaskDetailsProps) {
  const [scheduling, setScheduling] = useState(false)
  const chip = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (takeFocus(focusRequest)) chip.current?.focus()
  }, [focusRequest, takeFocus])
  return (
    <aside
      data-inspector=""
      data-open={open || undefined}
      aria-label="Детали задачи"
      className="today-inspector"
      onFocus={onEnter}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onExit()
      }}
      onKeyDown={(event) => {
        // «Расписание» and the menus close themselves first: their Escape arrives handled.
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          onLeave()
        }
      }}
    >
      <div className="inspector-label">
        <Button
          className="inspector-back -ml-2"
          variant="ghost"
          size="sm"
          type="button"
          onClick={onLeave}
        >
          <ArrowLeft /> Назад
        </Button>
        <InspectorCaption />
      </div>
      <div className="task-details">
        <h2 className="detail-title">{title}</h2>
        <SchedulePicker
          chipRef={chip}
          day={day}
          today={today}
          minutes={minutes}
          open={scheduling}
          onOpenChange={setScheduling}
          onSave={saveTime}
          error={scheduling && saveError}
        />
        {open && !scheduling && saveError}
      </div>
      <div className="detail-actions">
        <TimeToolsMenu title={title} variant="details" />
        <Button
          variant="ghost"
          size="sm"
          type="button"
          disabled={completionLocked}
          onClick={() => setCompleted(!completed)}
        >
          {completed ? (
            <>
              Выполнено <Check />
            </>
          ) : (
            <>
              <Check /> Выполнить
            </>
          )}
        </Button>
      </div>
    </aside>
  )
}
