import type { ComponentProps, KeyboardEvent } from 'react'
import { ArrowLeft, PanelRight, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { PanelTabs, useSidePanel } from '@/modules/side-panel'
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
  /** Escape, × or, below 1080 px, «Назад». */
  onLeave: () => void
} & ComponentProps<'aside'>

/** The details or the new task: beside the list in a wide window. An open Assistant shares the panel with them. */
export const Inspector = observer(function Inspector({
  label,
  caption,
  open = false,
  onLeave,
  children,
  ...props
}: InspectorProps) {
  const panel = useSidePanel()
  const leaveOnEscape = (event: KeyboardEvent) => {
    // «Расписание», the menus and dialogs close themselves first: their Escape arrives handled.
    // An input method takes its own Escape.
    if (event.key !== 'Escape' || event.defaultPrevented) return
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
      {panel?.isAssistantOpen && (
        <header className="assistant-head">
          <PanelTabs panel={panel} />
        </header>
      )}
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
        <span className="inspector-caption">
          <PanelRight aria-hidden /> {caption}
        </span>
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
      </div>
      {children}
    </aside>
  )
})
