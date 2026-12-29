import { createContext, use } from 'react'
import type { Assistant } from '@steady/stores/assistant'
import type { AssistantDesk } from './assistant-desk'

type AssistantHere = {
  /** Whether this build knows where the Assistant is; without it nothing tells of the Assistant. */
  isAvailable: boolean
  /** The one of the open account; null for a guest and until the space is open. */
  assistant: Assistant | null
  /** The window around it; null without an open space. */
  desk: AssistantDesk | null
}

export const AssistantContext = createContext<AssistantHere>({
  isAvailable: false,
  assistant: null,
  desk: null,
})

export const useAssistant = () => use(AssistantContext)
