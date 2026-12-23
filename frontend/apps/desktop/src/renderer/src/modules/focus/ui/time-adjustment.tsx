import { useId, useRef, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { canAdjust } from '@steady/task-sync/time-session'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import type { FocusSession, ShownSession } from '../model/session'
import { AdjustmentForm } from './adjustment-form'

type TimeAdjustmentProps = { focus: FocusSession; shown: ShownSession }

/**
 * «Изменить остаток» beside the time of a work interval; the session goes on meanwhile. It begins with the
 * last change, so the same one again is one press.
 */
export function TimeAdjustment({ focus, shown }: TimeAdjustmentProps) {
  if (!canAdjust(shown.session)) return null
  // The next interval has a closed one of its own, whatever was open as this one ended.
  return <Adjustment key={shown.session.pomodoro?.interval} focus={focus} shown={shown} />
}

function Adjustment({ focus, shown }: TimeAdjustmentProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const place = useRef<Element | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          aria-label="Изменить оставшееся время"
          title="Изменить оставшееся время"
        >
          <Settings2 />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        aria-labelledby={id}
        className="w-62 p-3"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          field.current?.select()
        }}
      >
        <AdjustmentForm
          focus={focus}
          shown={shown}
          field={field}
          heading={<h3 id={id}>Изменить остаток</h3>}
          onApply={() => {
            // With nothing left the stage is over, and this button goes: its neighbour takes the focus.
            place.current = trigger.current?.closest('.focus-shelf, .focus-card') ?? null
            setOpen(false)
          }}
          onApplied={() =>
            setTimeout(() => {
              if (document.activeElement === document.body)
                place.current?.querySelector<HTMLElement>('.focus-actions button')?.focus()
            }, 100)
          }
        />
      </PopoverContent>
    </Popover>
  )
}
