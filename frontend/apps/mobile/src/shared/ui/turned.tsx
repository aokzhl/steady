import { useEffect, type PropsWithChildren } from 'react'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { instant, shiftSpring, useReducedMotion } from '@/shared/lib/motion'

/** An arrow turned `by` degrees; it turns there when that changes. */
export function Turned({ by, children }: PropsWithChildren<{ by: number }>) {
  const reduced = useReducedMotion()
  const angle = useSharedValue(by)
  useEffect(() => {
    angle.set(instant || reduced ? by : withSpring(by, shiftSpring))
  }, [by, reduced, angle])
  const turn = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.get()}deg` }] }))
  return <Animated.View style={turn}>{children}</Animated.View>
}
