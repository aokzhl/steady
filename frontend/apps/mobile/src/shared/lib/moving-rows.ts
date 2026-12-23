import { useCallback, useRef } from 'react'

/** How long after a row left its list the next one may be under the same finger, in ms. */
const rowsMove = 500

/**
 * For a command that takes its own row, chip or button away: the returned function runs it, but not
 * for a second quick tap, which would act on what moved to the place of the first. The command tells
 * whether it was done, and the function whether it ran and was.
 */
export function useMovingRows() {
  const from = useRef(-Infinity)
  return useCallback(async (act: () => Promise<boolean>) => {
    if (Date.now() < from.current) return false
    from.current = Infinity
    const done = await act()
    from.current = done ? Date.now() + rowsMove : -Infinity
    return done
  }, [])
}
