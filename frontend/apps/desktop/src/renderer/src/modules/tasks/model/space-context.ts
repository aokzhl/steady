import { createContext, use } from 'react'
import type { OpenSpace } from './open-space'
import { useRestoredPlace } from '../commons/model/place-context'

export const SpaceContext = createContext<OpenSpace | null>(null)

/**
 * The open space of the window; null without one, as when the account cannot be read, and until the place
 * the user left it at is known. It never changes while it is open.
 */
export function useOpenSpace() {
  const space = use(SpaceContext)
  return useRestoredPlace() && space
}
