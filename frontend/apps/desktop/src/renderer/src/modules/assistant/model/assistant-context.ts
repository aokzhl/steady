import { createContext, use } from 'react'
import type { Assistant } from '@steady/stores/assistant'

type AssistantHere = {
  /** Whether this build knows where the Assistant is; without it nothing tells of the Assistant. */
  isAvailable: boolean
  /** The one of the open account; null for a guest and until the space is open. */
  assistant: Assistant | null
}

export const AssistantContext = createContext<AssistantHere>({
  isAvailable: false,
  assistant: null,
})

export const useAssistant = () => use(AssistantContext)
