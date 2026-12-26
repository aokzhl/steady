import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { morePeriods, periodLabel } from '@steady/task-sync/list-filter'
import type { Period } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'

/** How long the pointer rests on the button before the menu opens, and off both before it closes. */
const openAfter = 120
const closeAfter = 250

/** Whether the user is in the middle of a text, which the menu must not take the keyboard from. */
function isTyping() {
  const field = document.activeElement
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
    return field.type !== 'radio' && field.value !== ''
  return field instanceof HTMLElement && field.isContentEditable
}

/**
 * «Ещё ▾» with the periods that have no button of their own. It opens under the pointer, by a press
 * and from the keyboard, and a period applies only once it is chosen. A menu that opened under the
 * pointer closes when the pointer goes away; pressed, it stays.
 */
export const MorePeriods = ({
  value,
  onChange,
}: {
  value: Period
  onChange: (period: Period) => void
}) => {
  const [open, setOpen] = useState(false)
  /** What had the focus before the pointer opened the menu; null for a menu the user opened. */
  const before = useRef<Element | null>(null)
  const hovering = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const chosen = morePeriods.includes(value)

  function changeOpen(next: boolean) {
    clearTimeout(timer.current)
    hovering.current = false
    setOpen(next)
  }
  function enter({ pointerType }: PointerEvent) {
    clearTimeout(timer.current)
    if (pointerType !== 'mouse' || open || isTyping()) return
    timer.current = setTimeout(() => {
      before.current = document.activeElement
      hovering.current = true
      setOpen(true)
    }, openAfter)
  }
  function leave() {
    clearTimeout(timer.current)
    if (hovering.current) timer.current = setTimeout(() => changeOpen(false), closeAfter)
  }
  return (
    // Not modal: under a modal menu the page does not see where the pointer goes.
    <DropdownMenu open={open} onOpenChange={changeOpen} modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="segment-menu"
          data-chosen={chosen || undefined}
          aria-label={chosen ? 'Ещё периоды: ' + periodLabel(value) : 'Ещё периоды'}
          onPointerEnter={enter}
          onPointerLeave={leave}
          onPointerDown={(event) => {
            before.current = null
            if (!hovering.current) return
            // The press keeps the menu that is open already instead of closing it.
            event.preventDefault()
            hovering.current = false
          }}
        >
          {chosen ? periodLabel(value) : 'Ещё'}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-48"
        onPointerEnter={() => clearTimeout(timer.current)}
        onPointerLeave={leave}
        onCloseAutoFocus={(event) => {
          const back = before.current
          before.current = null
          if (!(back instanceof HTMLElement) || back === document.body) return
          // The user has not come here with the focus.
          event.preventDefault()
          back.focus()
        }}
      >
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onChange(morePeriods.find((period) => period === next)!)}
        >
          {morePeriods.map((period) => (
            <DropdownMenuRadioItem key={period} value={period}>
              {periodLabel(period)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
