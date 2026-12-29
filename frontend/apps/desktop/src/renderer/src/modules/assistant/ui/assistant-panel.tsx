import { useEffect, useRef, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { AssistantChat } from '@steady/stores/assistant'
import { PanelTabs, usePlaceMotion, type SidePanel } from '@/modules/side-panel'
import { moving } from '@/shared/lib/motion'
import { Button } from '@/shared/ui/button'
import { useChat } from '../model/chat-context'
import { Composer } from './composer'
import { Talk } from './talk'

const slides = moving({
  ...{ to: { translate: '100% 0' }, motion: '--motion-sheet' },
  unless: '.assistant-sheet:not([data-copy])',
})

type AssistantPanelProps = {
  panel: SidePanel | null
  /** Opens the sign-in of an account whose session is over. */
  onSignIn: () => void
  /** Takes the focus when what had it before the panel is gone. */
  focusBack: () => void
}

/**
 * The Assistant at the right of the window, in every module: in a wide window beside the workspace, in the
 * place of the details, and below 1080 px over it.
 */
export const AssistantPanel = observer(function AssistantPanel(props: AssistantPanelProps) {
  const { panel } = props
  const chat = useChat()
  const isOpen = Boolean(chat && panel?.isAssistantOpen)
  const place = usePlaceMotion(isOpen)
  return (
    <div ref={place} className="assistant-place">
      {isOpen && chat && panel && <ChatPanel {...props} chat={chat} panel={panel} />}
    </div>
  )
})

const ChatPanel = observer(function ChatPanel({
  chat,
  panel,
  onSignIn,
  focusBack,
}: AssistantPanelProps & { chat: AssistantChat; panel: SidePanel }) {
  const { isAssistantShown } = panel
  const field = useRef<HTMLTextAreaElement>(null)
  /** Where the focus was before the panel took it, and how to give it back. */
  const before = useRef<Element | null>(null)
  const back = useRef(focusBack)
  useEffect(() => {
    back.current = focusBack
  })
  useEffect(() => void chat.open(), [chat])
  useEffect(() => {
    if (!isAssistantShown) return
    before.current ??= document.activeElement
    field.current?.focus({ preventScroll: true })
  }, [isAssistantShown])
  // Closed: only the focus that goes away with it is given back.
  useEffect(
    () => () => {
      const { activeElement } = document
      if (activeElement && activeElement !== document.body) return
      const { current } = before
      if (current instanceof HTMLElement && current !== document.body && current.isConnected)
        current.focus({ preventScroll: true })
      else back.current()
    },
    [],
  )
  const closeOnEscape = (event: KeyboardEvent) => {
    // The menus over it close themselves first, and an input method takes its own Escape.
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
    event.preventDefault()
    panel.closeAssistant()
  }
  return (
    <aside
      ref={slides}
      aria-label="Ассистент"
      className="assistant-sheet"
      data-behind={!isAssistantShown || undefined}
      onKeyDown={closeOnEscape}
    >
      <header className="assistant-head">
        <PanelTabs panel={panel} />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Закрыть Ассистента"
          onClick={panel.closeAssistant}
        >
          <X />
        </Button>
      </header>
      <Talk chat={chat} />
      <Composer ref={field} chat={chat} onSignIn={onSignIn} />
    </aside>
  )
})
