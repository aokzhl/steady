import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, PanelRight, X } from 'lucide-react'
import { Button } from '@/shared/ui/button'
import { SchedulePicker } from './schedule-picker'
import { TimeToolsMenu } from './time-tools-menu'

type TaskDetailsProps = {
  title: string
  time: string
  completed: boolean
  /** The save error; it shows in «Расписание» while that is open. */
  saveError: ReactNode
  saveTime: (time: string) => Promise<boolean>
  setCompleted: (completed: boolean) => void
  onClose: () => void
}

/**
 * The inspector of the guest task: docked beside the list in a wide window, in place of the
 * list below 1080 px. It opens with the focus on the schedule chip.
 */
export function TaskDetails({
  title,
  time,
  completed,
  saveError,
  saveTime,
  setCompleted,
  onClose,
}: TaskDetailsProps) {
  const [scheduling, setScheduling] = useState(false)
  const chip = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    chip.current?.focus()
  }, [])
  return (
    <aside
      data-inspector=""
      aria-label="Детали задачи"
      className="today-inspector"
      onKeyDown={(event) => {
        // «Расписание» and the menus close themselves first: their Escape arrives handled.
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          onClose()
        }
      }}
    >
      <div className="inspector-label">
        <Button
          className="inspector-back -ml-2"
          variant="ghost"
          size="sm"
          type="button"
          onClick={onClose}
        >
          <ArrowLeft /> Назад
        </Button>
        <span className="inspector-caption">
          <PanelRight aria-hidden /> Детали
        </span>
        <Button
          className="inspector-close ml-auto"
          variant="ghost"
          size="icon-xs"
          type="button"
          aria-label="Закрыть детали"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <div className="task-details">
        <h2 className="detail-title">{title}</h2>
        <SchedulePicker
          chipRef={chip}
          time={time}
          open={scheduling}
          onOpenChange={setScheduling}
          onSave={saveTime}
          error={scheduling && saveError}
        />
        {!scheduling && saveError}
      </div>
      <div className="detail-actions">
        <TimeToolsMenu title={title} variant="details" />
        <Button variant="ghost" size="sm" type="button" onClick={() => setCompleted(!completed)}>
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
