import { useId } from 'react'
import { ChevronDown } from 'lucide-react'
import { repeatChoices, repeatLabel, weekDays, weeklyNote } from '@steady/task-sync/recurrence'
import type { Repeat, RepeatKind } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'

/** Radix menus take only strings for the values of their items. */
const none = 'none'

type RepeatOptionsProps = {
  repeat: Repeat | null
  onKind: (kind: RepeatKind | null) => void
  /** Takes a day of the week for «По дням недели», or takes it away. */
  onWeekDay: (day: number) => void
}

/** «Повторение» of «Расписание»: the kind of the repeat, and its days of the week. */
export const RepeatOptions = ({ repeat, onKind, onWeekDay }: RepeatOptionsProps) => {
  const id = useId()
  const kind = repeat?.kind ?? null
  return (
    <section className="schedule-options" aria-labelledby={id}>
      <h4 id={id}>Повторение</h4>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            id={id + 'kind'}
            aria-label={'Правило повторения: ' + repeatLabel(kind)}
            className="repeat-kind"
          >
            {repeatLabel(kind)}
            <ChevronDown aria-hidden className="ml-auto opacity-50" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
          <DropdownMenuRadioGroup
            value={kind ?? none}
            onValueChange={(chosen) =>
              onKind(repeatChoices.find((choice) => (choice ?? none) === chosen) ?? null)
            }
          >
            {repeatChoices.map((choice) => (
              <DropdownMenuRadioItem key={choice ?? none} mark="check" value={choice ?? none}>
                {repeatLabel(choice)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* It is told as it is chosen: the day of the draft is only of the first week. */}
      <p role="status" className="schedule-reason empty:hidden">
        {kind === 'weekly' ? weeklyNote : null}
      </p>
      {repeat?.kind === 'days' && (
        <div role="group" aria-label="Дни недели" className="week-days">
          {weekDays.map(({ day, short, label }) => {
            const on = repeat.days.includes(day)
            return (
              <Button
                key={day}
                type="button"
                variant={on ? 'default' : 'secondary'}
                size="icon-xs"
                aria-pressed={on}
                aria-label={label}
                // The last one stays: a repeat has at least one day.
                aria-disabled={(on && repeat.days.length === 1) || undefined}
                onClick={() => onWeekDay(day)}
              >
                {short}
              </Button>
            )
          })}
        </div>
      )}
    </section>
  )
}
