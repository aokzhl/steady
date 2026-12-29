import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PlaceStore } from '@steady/stores'
import { Assistant } from '@steady/stores/assistant'
import { hasAssistant } from '@/shared/api'
import { assistantApi } from '../api/assistant-api'
import { AssistantContext } from '../model/assistant-context'

type AssistantProviderProps = {
  /** The id of the account; null for a guest. */
  account: string | null
  /** The scope of its open space; null for a guest and until the space is open. */
  scope: string | null
  /** Where the user is in the open space. */
  place: PlaceStore | null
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
export const AssistantProvider = ({ account, scope, place, children }: AssistantProviderProps) => {
  const [isAvailable, setAvailable] = useState(false)
  const [assistant, setAssistant] = useState<Assistant | null>(null)
  useEffect(() => void hasAssistant().then(setAvailable), [])
  useEffect(() => {
    if (account === null || scope === null || !place) return
    let stop = () => {}
    let isGone = false
    void hasAssistant().then((isThere) => {
      if (!isThere || isGone) return
      const { chat = null, assistant: access = null } = place.view ?? {}
      const opened = new Assistant({
        api: assistantApi(scope),
        remembered: { chat, assistant: access },
        draft: drafts.get(account) ?? '',
        remember: (change) => place.move(change),
        newId: () => crypto.randomUUID(),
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
  }, [account, scope, place])
  const here = useMemo(() => ({ isAvailable, assistant }), [isAvailable, assistant])
  return <AssistantContext value={here}>{children}</AssistantContext>
}
