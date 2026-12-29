import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PlaceStore } from '@steady/stores'
import { Assistant, SeenContext } from '@steady/stores/assistant'
import { hasAssistant } from '@/shared/api'
import { assistantApi } from '../api/assistant-api'
import { AssistantContext } from '../model/assistant-context'
import type { AssistantDesk } from '../model/assistant-desk'

type AssistantProviderProps = {
  /** The id of the account; null for a guest. */
  account: string | null
  /** The scope of its open space; null for a guest and until the space is open. */
  scope: string | null
  /** Where the user is in the open space. */
  place: PlaceStore | null
  /** The window around it, one for the open space. */
  desk: AssistantDesk | null
  children: ReactNode
}

/**
 * What was typed to the Assistant, by the ids of the accounts: a new sign-in after a session that ended opens the
 * space of the same account anew. It goes away with the window.
 */
const drafts = new Map<string, string>()

/**
 * The Assistant of the account, one for the open space: a reply goes on and the draft stays while the panel is
 * closed. Without an account or an address of the Assistant there is none.
 */
export const AssistantProvider = (props: AssistantProviderProps) => {
  const { account, scope, place, desk, children } = props
  const [isAvailable, setAvailable] = useState(false)
  const [assistant, setAssistant] = useState<Assistant | null>(null)
  useEffect(() => {
    let stop = () => {}
    let isGone = false
    void hasAssistant().then((isThere) => {
      if (isGone) return
      setAvailable(isThere)
      if (!isThere || account === null || scope === null || !place || !desk) return
      const { chat = null, assistant: access = null } = place.view ?? {}
      const opened = new Assistant({
        api: assistantApi(scope),
        remembered: { chat, assistant: access },
        draft: drafts.get(account) ?? '',
        remember: (change) => place.move(change),
        newId: () => crypto.randomUUID(),
        context: new SeenContext(desk.seen),
        openScreen: desk.openScreen,
      })
      const stopFollowing = opened.start()
      setAssistant(opened)
      stop = () => {
        stopFollowing()
        drafts.set(account, opened.chat.draft)
        setAssistant(null)
      }
    })
    return () => {
      isGone = true
      stop()
    }
  }, [account, scope, place, desk])
  const here = useMemo(() => ({ isAvailable, assistant, desk }), [isAvailable, assistant, desk])
  return <AssistantContext value={here}>{children}</AssistantContext>
}
