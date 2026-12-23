import { useId, useRef, useState } from 'react'
import { Minus, Plus, Settings2 } from 'lucide-react'
import {
  adjustedTime,
  canAdjust,
  firstAdjustment,
  isAdjustment,
  mostAdjustment,
} from '@steady/task-sync/time-session'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import type { FocusSession, ShownSession } from '../model/session'
import { useTicking } from './session-time'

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
  const { session } = shown
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const id = useId()
  const minutes = typed.trim() === '' ? NaN : Number(typed)
  /** Nothing to add is told as it is, but there is nothing to apply. */
  const valid = minutes === 0 || isAdjustment(minutes)
  const step = (by: number) =>
    setTyped(
      String(Math.max(-mostAdjustment, Math.min(mostAdjustment, (valid ? minutes : 0) + by))),
    )
  async function apply() {
    if (!isAdjustment(minutes)) return field.current?.focus()
    // With nothing left the stage is over, and this button goes: its neighbour takes the focus.
    const place = trigger.current?.closest('.focus-shelf, .focus-card')
    setOpen(false)
    if (!(await focus.adjust(session, minutes))) return
    setTimeout(() => {
      if (document.activeElement === document.body)
        place?.querySelector<HTMLElement>('.focus-actions button')?.focus()
    }, 100)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setTyped(String(session.pomodoro?.adjustment ?? firstAdjustment))
        setOpen(next)
      }}
    >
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
        <form
          noValidate
          className="time-adjustment"
          onSubmit={(event) => {
            event.preventDefault()
            void apply()
          }}
        >
          <h3 id={id}>Изменить остаток</h3>
          <div>
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              aria-label="Убавить минуту"
              disabled={minutes <= -mostAdjustment}
              onClick={() => step(-1)}
            >
              <Minus />
            </Button>
            <Input
              ref={field}
              type="number"
              min={-mostAdjustment}
              max={mostAdjustment}
              step={1}
              aria-label="Приращение, минуты"
              aria-invalid={valid ? undefined : true}
              className="text-center"
              value={typed}
              onChange={({ target }) => setTyped(target.value)}
            />
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              aria-label="Прибавить минуту"
              disabled={minutes >= mostAdjustment}
              onClick={() => step(1)}
            >
              <Plus />
            </Button>
          </div>
          <div>
            {valid ? (
              <AdjustedTime shown={shown} minutes={minutes} />
            ) : (
              <span role="alert" className="text-destructive">
                Целое число от −{mostAdjustment} до {mostAdjustment}
              </span>
            )}
            <Button
              type="submit"
              size="sm"
              className="aria-disabled:opacity-50"
              aria-disabled={!isAdjustment(minutes) || undefined}
            >
              Применить
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}

/** What the time will be, going down with it. */
function AdjustedTime({ shown, minutes }: { shown: ShownSession; minutes: number }) {
  const passed = useTicking(shown)
  return <span>Новый остаток: {adjustedTime(shown.session, minutes, passed).text}</span>
}
