import { useCallback, useLayoutEffect, useState } from 'react'

/**
 * For what is watched inside an `Activity`: hidden, it is not, so shown again it still has what was read
 * before. `stale` tells so until `renew` is called with the first new reading.
 */
export function useShownAgain() {
  const [stale, setStale] = useState(false)
  useLayoutEffect(() => () => setStale(true), [])
  return { stale, renew: useCallback(() => setStale(false), []) }
}

/** Keeps the place of what is `stale`, and shows and offers none of it. */
export const whileStale = (stale: boolean) =>
  stale ? ({ opacity: 0, pointerEvents: 'none' } as const) : null
