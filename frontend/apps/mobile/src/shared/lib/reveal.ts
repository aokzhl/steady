import { createContext, use, type RefObject } from 'react'
import type { HostInstance } from 'react-native'

/** Scrolls a part of the content into the space the keyboard leaves. */
export type Reveal = (part: RefObject<HostInstance | null>) => void

export const RevealContext = createContext<Reveal>(() => {})

/**
 * Brings a part of the sheet around into view, as a field that moved down under the keyboard: iOS
 * scrolls to a field neither when it takes the focus nor when it moves.
 */
export const useReveal = () => use(RevealContext)
