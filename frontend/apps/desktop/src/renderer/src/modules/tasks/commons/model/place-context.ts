import { createContext, use } from 'react'
import type { WindowPlace } from './window-place'

/** Null while the account context is still being read. */
export const PlaceContext = createContext<WindowPlace | null | undefined>(undefined)

// The value of the Context never changes while a space is open: a component that reads it is an
// `observer` and is drawn anew only with the fields it reads.

/** Where the user is in the window; null until the place they left it at is known. */
export function useRestoredPlace() {
  const place = use(PlaceContext)
  if (place === undefined) throw new Error('The place is read outside WindowProvider')
  return place?.isRestored ? place : null
}

/** The same for what shows only at a known place. */
export function useWindowPlace() {
  const place = useRestoredPlace()
  if (place === null) throw new Error('The window is shown before its place is restored')
  return place
}
