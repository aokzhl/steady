import { useEffect, useState, type ReactNode } from 'react'
import type { PlaceStore } from '@steady/stores'
import { AssistantChat } from '@steady/stores/assistant'
import { hasAssistant } from '@/shared/api'
import { chatApi } from '../api/chat-api'
import { ChatContext } from '../model/chat-context'

type AssistantProviderProps = {
  /** The open space of an account; null for a guest and until it is known. */
  account: { scope: string; place: PlaceStore } | null
  children: ReactNode
}

/**
 * The chat of the account with the Assistant, one for the open space: a reply goes on and the draft stays
 * while the panel is closed. Without an account or an address of the Assistant there is none.
 */
export const AssistantProvider = ({ account, children }: AssistantProviderProps) => {
  const [chat, setChat] = useState<AssistantChat | null>(null)
  const scope = account?.scope
  const place = account?.place
  useEffect(() => {
    if (scope === undefined || !place) return
    let stop = () => {}
    let isGone = false
    void hasAssistant().then((isThere) => {
      if (!isThere || isGone) return
      const opened = new AssistantChat({
        api: chatApi(scope),
        chat: place.view?.chat ?? null,
        remember: (id) => place.move({ chat: id }),
        newId: () => crypto.randomUUID(),
      })
      const stopFollowing = opened.start()
      setChat(opened)
      stop = () => {
        stopFollowing()
        setChat(null)
      }
    })
    return () => {
      isGone = true
      stop()
    }
  }, [scope, place])
  return <ChatContext value={chat}>{children}</ChatContext>
}
