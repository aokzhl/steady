import { Activity, useEffect, useState, type ReactNode } from 'react'
import { StyleSheet } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { fade, instant, shiftBy, shiftSpring, swapOut, useReducedMotion } from '@/shared/lib/motion'

/**
 * One of the places of a screen, on it while it is `open`. The one that was open is gone before the next
 * comes, which shifts in from its side of the bar: `side` is −1 for a place before the open one, 1 for one
 * after it. It is there from the first time on: behind another one it watches nothing and keeps its state and
 * its place, unless it is `forgotten` there.
 */
export function Place({
  open,
  side,
  forgotten = false,
  children,
}: {
  open: boolean
  side: -1 | 0 | 1
  forgotten?: boolean
  children: ReactNode
}) {
  const reduced = useReducedMotion()
  const [opened, setOpened] = useState(open)
  /** It is still seen on its way out. */
  const [seen, setSeen] = useState(open)
  if (open && !opened) setOpened(true)
  if (open && !seen) setSeen(true)
  if (instant && seen !== open) setSeen(open)
  const [last, setLast] = useState(children)
  if (open && last !== children) setLast(children)
  const visible = useSharedValue(open ? 1 : 0)
  const left = useSharedValue(open ? 0 : side)
  useEffect(() => {
    if (instant) return
    if (open) {
      visible.set(withDelay(swapOut.duration!, withTiming(1, fade)))
      left.set(withDelay(swapOut.duration!, withSpring(0, shiftSpring)))
      return
    }
    visible.set(withTiming(0, swapOut))
    const timer = setTimeout(() => {
      setSeen(false)
      left.set(side)
    }, swapOut.duration!)
    return () => clearTimeout(timer)
  }, [open, side, visible, left])
  const motion = useAnimatedStyle(() => ({
    opacity: visible.get(),
    transform: [{ translateX: reduced ? 0 : left.get() * shiftBy }],
  }))
  if (!opened || (forgotten && !open && !seen)) return null
  return (
    <Animated.View
      pointerEvents={open ? 'box-none' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, motion]}
    >
      <Activity mode={open || seen ? 'visible' : 'hidden'}>{open ? children : last}</Activity>
    </Animated.View>
  )
}
