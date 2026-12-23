import type { ComponentProps, KeyboardEvent } from 'react'
import { ArrowLeft, PanelRight, X } from 'lucide-react'
import { Button } from '@/shared/ui/button'

type InspectorProps = {
  /** The name of the region for assistive technologies. */
  label: string
  caption: string
  /**
   * Whether the user works in it: below 1080 px it shows only then, in place of the list, and has
   * «Назад».
   */
  open?: boolean
  /** Escape or «Назад». Without it the inspector stays. */
  onLeave?: () => void
  /** Whether a wide window shows × for `onLeave`. */
  closable?: boolean
} & ComponentProps<'aside'>

/** The place of the details and the new task: docked beside the list in a wide window. */
export function Inspector({
  label,
  caption,
  open = false,
  onLeave,
  closable = false,
  children,
  ...props
}: InspectorProps) {
  const leaveOnEscape = (event: KeyboardEvent) => {
    // «Расписание», the menus and dialogs close themselves first: their Escape arrives handled.
    // An input method takes its own Escape.
    if (event.key !== 'Escape' || event.defaultPrevented || !onLeave) return
    if (event.nativeEvent.isComposing) return
    event.preventDefault()
    onLeave()
  }
  return (
    <aside
      data-inspector=""
      data-open={open || undefined}
      aria-label={label}
      className="today-inspector"
      onKeyDown={leaveOnEscape}
      {...props}
    >
      <div className="inspector-label">
        {onLeave && (
          <Button
            className="inspector-back -ml-2"
            variant="ghost"
            size="sm"
            type="button"
            onClick={onLeave}
          >
            <ArrowLeft /> Назад
          </Button>
        )}
        <span className="inspector-caption">
          <PanelRight aria-hidden /> {caption}
        </span>
        {closable && (
          <Button
            className="inspector-close ml-auto"
            variant="ghost"
            size="icon-xs"
            type="button"
            aria-label="Закрыть панель"
            onClick={onLeave}
          >
            <X />
          </Button>
        )}
      </div>
      {children}
    </aside>
  )
}
