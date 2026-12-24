import { useState } from 'react'
import { useAnimatedReaction } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

/**
 * Tells React where a view stands as its movement ends, `part` of the way from 0 to 1. Until React draws
 * something itself, it knows only where the view started, and a tap or the place of a menu would go by that.
 * It is told once when a tap already finds what it is meant for, and once more at the end. The result is the
 * `nativeID` of a view, which changes with it.
 */
export function useStill(part: () => number) {
  const [times, setTimes] = useState(0)
  const tell = () => setTimes((count) => count + 1)
  useAnimatedReaction(
    () => {
      const now = part()
      return now > 0.999 ? 2 : now > 0.97 ? 1 : 0
    },
    (now, before) => {
      if (now > (before ?? 0)) scheduleOnRN(tell)
    },
  )
  return 'still-' + times
}
