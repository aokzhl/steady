import { useEffect, useState, type ReactNode } from 'react'
import type { PlaceStore } from '@steady/stores'
import { AssistantChat } from '@steady/stores/assistant'
import { hasAssistant } from '@/shared/api'
import { chatApi } from '../api/chat-api'
import { ChatContext } from '../model/chat-context'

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
 * The chat of the account with the Assistant, one for the open space: a reply goes on and the draft stays
 * while the panel is closed. Without an account or an address of the Assistant there is none.
 */
export const AssistantProvider = ({ account, scope, place, children }: AssistantProviderProps) => {
  const [chat, setChat] = useState<AssistantChat | null>(null)
  useEffect(() => {
    if (account === null || scope === null || !place) return
    let stop = () => {}
    let isGone = false
    void hasAssistant().then((isThere) => {
      if (!isThere || isGone) return
      const opened = new AssistantChat({
        api: chatApi(scope),
        chat: place.view?.chat ?? null,
        draft: drafts.get(account) ?? '',
        remember: (id) => place.move({ chat: id }),
        newId: () => crypto.randomUUID(),
      })
      const stopFollowing = opened.start()
      setChat(opened)
      stop = () => {
        stopFollowing()
        drafts.set(account, opened.draft)
        setChat(null)
      }
    })
    return () => {
      isGone = true
      stop()
    }
  }, [account, scope, place])
  return <ChatContext value={chat}>{children}</ChatContext>
}
