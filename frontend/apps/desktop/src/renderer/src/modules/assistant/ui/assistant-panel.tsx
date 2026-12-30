import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react'
import { History, Plus, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Assistant } from '@steady/stores/assistant'
import { PanelTabs, usePlaceMotion, useSidePanel, type SidePanel } from '@/modules/side-panel'
import { moving } from '@/shared/lib/motion'
import { Button } from '@/shared/ui/button'
import { useAssistant } from '../model/assistant-context'
import { Composer, ReadOnlyBar } from './composer'
import { Consent } from './consent'
import { PastChats } from './past-chats'
import { Talk } from './talk'

const slides = moving({
  ...{ to: { translate: '100% 0' }, motion: '--motion-sheet' },
  unless: '.assistant-sheet:not([data-copy])',
})

type AssistantPanelProps = {
  /** Opens the sign-in of an account whose session is over. */
  onSignIn: () => void
  /** Opens the task of the session of a time tool. */
  onOpenSession: () => void
  /** Takes the focus when what had it before the panel is gone. */
  focusBack: () => void
}

/**
 * The Assistant at the right of the window, in every module: in a wide window beside the workspace, in the
 * place of the details, and below 1080 px over it.
 */
export const AssistantPanel = observer(function AssistantPanel(props: AssistantPanelProps) {
  const panel = useSidePanel()
  const { assistant } = useAssistant()
  const isOpen = Boolean(assistant?.isThere && panel?.isAssistantOpen)
  const isClosed = assistant?.access === 'closed'
  useEffect(() => {
    // The account has left the beta while it was open.
    if (isClosed) panel?.closeAssistant()
  }, [isClosed, panel])
  const place = usePlaceMotion(isOpen)
  return (
    <div ref={place} className="assistant-place">
      {isOpen && assistant && panel && <OpenPanel {...props} assistant={assistant} panel={panel} />}
    </div>
  )
})

const OpenPanel = observer(function OpenPanel({
  assistant,
  panel,
  onSignIn,
  onOpenSession,
  focusBack,
}: AssistantPanelProps & { assistant: Assistant; panel: SidePanel }) {
  const { chat, isListShown, asksConsent } = assistant
  const { isAssistantShown, focusRequest } = panel
  const sheet = useRef<HTMLElement | null>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const place = useCallback((element: HTMLElement | null) => {
    sheet.current = element
    return slides(element)
  }, [])
  /** Where the focus was before the panel took it, and how to give it back. */
  const before = useRef<Element | null>(null)
  const back = useRef(focusBack)
  useEffect(() => {
    back.current = focusBack
  })
  useEffect(() => {
    if (isListShown) return
    void chat.open()
    // Another device may have gone on with it, also while this window was behind the others.
    const catchUp = () => void chat.catchUp()
    catchUp()
    window.addEventListener('focus', catchUp)
    return () => window.removeEventListener('focus', catchUp)
  }, [chat, isListShown])
  useEffect(() => {
    // Another device or the team may have changed the access.
    void assistant.refresh()
    return () => assistant.showList(false)
  }, [assistant])
  useEffect(() => {
    before.current ??= document.activeElement
    // The list leaves the focus at its button. A question never gives it to «Разрешить».
    if (!isListShown) (field.current ?? sheet.current)?.focus({ preventScroll: true })
  }, [focusRequest, chat, isListShown, asksConsent])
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
      ref={place}
      tabIndex={-1}
      aria-label="Ассистент"
      className="assistant-sheet"
      data-behind={!isAssistantShown || undefined}
      onKeyDown={closeOnEscape}
    >
      <header className="assistant-head">
        <PanelTabs panel={panel} />
        <div className="assistant-head-actions">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Прошлые чаты"
            title="Прошлые чаты"
            aria-pressed={isListShown}
            onClick={() => assistant.showList(!isListShown)}
          >
            <History />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Новый чат"
            title="Новый чат"
            onClick={() => assistant.newChat()}
          >
            <Plus />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Закрыть Ассистента"
            onClick={panel.closeAssistant}
          >
            <X />
          </Button>
        </div>
      </header>
      {isListShown ? (
        <PastChats assistant={assistant} />
      ) : asksConsent ? (
        <Consent assistant={assistant} onLater={panel.closeAssistant} onSignIn={onSignIn} />
      ) : (
        <>
          <Talk chat={chat} onOpenSession={onOpenSession} />
          {chat.isReadOnly ? (
            <ReadOnlyBar chat={chat} onTurnOn={() => assistant.askConsent()} onSignIn={onSignIn} />
          ) : (
            <Composer ref={field} chat={chat} onSignIn={onSignIn} />
          )}
        </>
      )}
    </aside>
  )
})
