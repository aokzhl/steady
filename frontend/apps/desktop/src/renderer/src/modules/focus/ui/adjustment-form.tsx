import { useState, type ReactNode, type RefObject } from 'react'
import { Minus, Plus } from 'lucide-react'
import type { Session } from '@steady/stores'
import {
  adjustedTime,
  firstAdjustment,
  isAdjustment,
  mostAdjustment,
} from '@steady/task-sync/time-session'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { useTicking } from './session-time'

type AdjustmentFormProps = {
  session: Session
  field: RefObject<HTMLInputElement | null>
  heading?: ReactNode
  /** The change is sent: the form goes. */
  onApply: () => void
  /** What is left has changed. */
  onApplied?: () => void
}

/** The minutes to add to what is left or to take from it. It begins with the last change. */
export const AdjustmentForm = ({
  session,
  field,
  heading,
  onApply,
  onApplied,
}: AdjustmentFormProps) => {
  const [typed, setTyped] = useState(() =>
    String(session.data.pomodoro?.adjustment ?? firstAdjustment),
  )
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
    if (await session.adjust(minutes)) onApplied?.()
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
          <AdjustedTime session={session} minutes={minutes} />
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
const AdjustedTime = ({ session, minutes }: { session: Session; minutes: number }) => {
  const passed = useTicking(session)
  return <span>Новый остаток: {adjustedTime(session.data, minutes, passed).text}</span>
}
