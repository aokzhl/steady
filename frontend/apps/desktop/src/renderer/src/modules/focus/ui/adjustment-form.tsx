import { useState, type ReactNode, type RefObject } from 'react'
import { Minus, Plus } from 'lucide-react'
import {
  adjustedTime,
  firstAdjustment,
  isAdjustment,
  mostAdjustment,
} from '@steady/task-sync/time-session'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import type { FocusSession, ShownSession } from '../model/session'
import { useTicking } from './session-time'

type AdjustmentFormProps = {
  focus: Pick<FocusSession, 'adjust'>
  shown: ShownSession
  field: RefObject<HTMLInputElement | null>
  heading?: ReactNode
  /** The change is sent: the form goes. */
  onApply: () => void
  /** What is left has changed. */
  onApplied?: () => void
}

/** The minutes to add to what is left or to take from it. It begins with the last change. */
export function AdjustmentForm({
  focus,
  shown,
  field,
  heading,
  onApply,
  onApplied,
}: AdjustmentFormProps) {
  const { session } = shown
  const [typed, setTyped] = useState(() => String(session.pomodoro?.adjustment ?? firstAdjustment))
  const minutes = typed.trim() === '' ? NaN : Number(typed)
  /** Nothing to add is told as it is, but there is nothing to apply. */
  const valid = minutes === 0 || isAdjustment(minutes)
  const step = (by: number) =>
    setTyped(
      String(Math.max(-mostAdjustment, Math.min(mostAdjustment, (valid ? minutes : 0) + by))),
    )
  async function apply() {
    if (!isAdjustment(minutes)) return field.current?.focus()
    onApply()
    if (await focus.adjust(session, minutes)) onApplied?.()
  }
  return (
    <form
      noValidate
      className="time-adjustment"
      onSubmit={(event) => {
        event.preventDefault()
        void apply()
      }}
    >
      {heading}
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
  )
}

/** What the time will be, going down with it. */
function AdjustedTime({ shown, minutes }: { shown: ShownSession; minutes: number }) {
  const passed = useTicking(shown)
  return <span>Новый остаток: {adjustedTime(shown.session, minutes, passed).text}</span>
}
