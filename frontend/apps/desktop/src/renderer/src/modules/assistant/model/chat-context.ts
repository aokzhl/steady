import { createContext, use } from 'react'
import type { AssistantChat } from '@steady/stores/assistant'

/** The chat of the open account; null where there is no Assistant, as for a guest. */
export const ChatContext = createContext<AssistantChat | null>(null)

export const useChat = () => use(ChatContext)
