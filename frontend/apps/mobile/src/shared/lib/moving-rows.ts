import { useState } from 'react'

/** How long after a row left its list the next one may be under the same finger, in ms. */
const rowsMove = 500

/**
 * For commands that move the rows, chips or buttons of a list: a second quick tap would act on what
 * came to the place of the first.
 */
export function createMovingRows() {
  let stillFrom = -Infinity
  const still = () => Date.now() >= stillFrom
  const moved = () => {
    stillFrom = Date.now() + rowsMove
  }
  return {
    /** Whether a tap means what is under it. */
    still,
    /** The rows have just moved. */
    moved,
    /**
     * Runs a command that takes its own row away, one at a time, unless the rows have just moved.
     * The command tells whether it was done, and this whether it ran and was.
     */
    async run(act: () => Promise<boolean>) {
      if (!still()) return false
      stillFrom = Infinity
      const done = await act()
      stillFrom = -Infinity
      if (done) moved()
      return done
    },
  }
}

export type MovingRows = ReturnType<typeof createMovingRows>

/** `createMovingRows` for as long as the component is there. */
export function useMovingRows() {
  return useState(createMovingRows)[0]
}
