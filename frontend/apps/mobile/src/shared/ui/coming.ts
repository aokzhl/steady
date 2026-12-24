import { useEffect } from 'react'
import {
  useAnimatedReaction,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { fade, instant, sheetSpring, useReducedMotion } from '@/shared/lib/motion'
import { useStill } from './still'
import { useLeaving } from './window'

/**
 * How far a window that comes and leaves as a whole is on the screen, from 0 to 1: with a spring for one
 * that slides in, or evenly for one that only fades, as every one does with less motion.
 */
export function useComing({ fades = false } = {}) {
  const reduced = useReducedMotion()
  const { leaving, gone } = useLeaving()
  const shown = useSharedValue(instant ? 1 : 0)
  const closing = useSharedValue(false)
  useEffect(() => {
    if (instant) return
    const to = leaving ? 0 : 1
    closing.set(leaving)
    shown.set(fades || reduced ? withTiming(to, fade) : withSpring(to, sheetSpring))
  }, [leaving, fades, reduced, shown, closing])
  useAnimatedReaction(
    () => closing.get() && shown.get() < 0.002,
    (over, before) => {
      if (over && !before) scheduleOnRN(gone)
    },
  )
  const still = useStill(() => {
    'worklet'
    return shown.get()
  })
  return { shown, slides: !fades && !reduced, still }
}
