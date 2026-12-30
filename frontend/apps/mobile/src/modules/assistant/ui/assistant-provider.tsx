import type { PlaceStore } from '@steady/stores'
import { createContext, use, useEffect, useState, type PropsWithChildren } from 'react'
import { assistantOrigin } from '../api/assistant-service'
import { AssistantPlace, type AssistantDesk } from '../model/assistant-place'

const AssistantContext = createContext<AssistantPlace | null>(null)

/** The Assistant of the open space: whoever reads it is an `observer`. */
export function useAssistant() {
  const place = use(AssistantContext)
  if (place === null) throw new Error('The Assistant is read outside AssistantProvider')
  return place
}

type AssistantProviderProps = PropsWithChildren<{
  /** The id of the account; null for a guest and until its place is known. */
  account: string | null
  /** Where the user is in its space. */
  place: PlaceStore | null
  /** The rest of the app, one for the open space. */
  desk: AssistantDesk | null
}>

/** The Assistant of the account for all the screens. Without an account or an address of the service there is none. */
export const AssistantProvider = ({ account, place, desk, children }: AssistantProviderProps) => {
  const [assistant] = useState(() => new AssistantPlace())
  useEffect(() => {
    if (assistantOrigin === null || account === null || !place || !desk) return
    return assistant.follow({ account, place, desk })
  }, [assistant, account, place, desk])
  return <AssistantContext value={assistant}>{children}</AssistantContext>
}
