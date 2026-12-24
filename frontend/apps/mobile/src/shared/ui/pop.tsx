import { useEffect, type ComponentProps } from 'react'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import {
  fade,
  instant,
  menuOut,
  menuScale,
  menuSpring,
  useReducedMotion,
} from '@/shared/lib/motion'
import { useLeaving } from './window'

/**
 * The panel of a menu or of a popover: it grows from the button that opened it, once its place is
 * known, and goes sooner than it came.
 */
export function Pop({
  ready,
  origin,
  style,
  ...props
}: ComponentProps<typeof Animated.View> & {
  ready: boolean
  /** The point it grows from, in the panel; it may stand outside. */
  origin: { x: number; y: number }
}) {
  const reduced = useReducedMotion()
  const { leaving, gone } = useLeaving({ types: false })
  const seen = useSharedValue(instant ? 1 : 0)
  const grown = useSharedValue(instant ? 1 : 0)
  useEffect(() => {
    if (leaving && !ready) return gone()
    if (instant || !ready) return
    if (leaving) {
      grown.set(withTiming(0, menuOut))
      seen.set(
        withTiming(0, menuOut, (over) => {
          if (over) scheduleOnRN(gone)
        }),
      )
      return
    }
    seen.set(withTiming(1, fade))
    grown.set(withSpring(1, menuSpring))
  }, [ready, leaving, gone, seen, grown])
  const motion = useAnimatedStyle(() => ({
    opacity: seen.get(),
    transform: [{ scale: reduced ? 1 : menuScale + (1 - menuScale) * grown.get() }],
  }))
  return (
    <Animated.View
      {...props}
      style={[
        style,
        { transformOrigin: [origin.x, origin.y, 0] },
        // Shown once its place is known, so it never flashes at the wrong spot.
        ready ? motion : { opacity: 0 },
      ]}
    />
  )
}
