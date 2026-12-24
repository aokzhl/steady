import { useEffect, useRef, useState, type PropsWithChildren, type ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import {
  fade,
  instant,
  menuScale,
  menuSpring,
  shiftBy,
  shiftSpring,
  swapOut,
  useReducedMotion,
} from '@/shared/lib/motion'

/** Fades its content in as it comes on screen; with another `key` another content does. */
export function Appear({ style, children }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const seen = useSharedValue(instant ? 1 : 0)
  useEffect(() => {
    if (!instant) seen.set(withTiming(1, fade))
  }, [seen])
  const visible = useAnimatedStyle(() => ({ opacity: seen.get() }))
  return <Animated.View style={[style, visible]}>{children}</Animated.View>
}

type Shown = { id: string; content: ReactNode }

/**
 * One content in the place of another: the previous one is gone before the next, by its `id`, comes, so
 * that neither shows through the other. Null is an empty place. The next one `rises` from below, or grows.
 */
export function Swap({
  id,
  rises = false,
  style,
  children,
}: PropsWithChildren<{ id: string | null; rises?: boolean; style?: StyleProp<ViewStyle> }>) {
  const reduced = useReducedMotion()
  const next: Shown | null = id === null ? null : { id, content: children }
  const [shown, setShown] = useState(next)
  const nextId = id
  const shownId = shown?.id ?? null
  const latest = useRef(next)
  useEffect(() => {
    latest.current = next
  })
  const seen = useSharedValue(1)
  const grown = useSharedValue(1)
  if (instant && nextId !== shownId) setShown(next)
  else if (next !== null && nextId === shownId && shown!.content !== children) setShown(next)
  useEffect(() => {
    if (instant) return
    if (nextId === shownId) {
      seen.set(withTiming(1, fade))
      grown.set(withSpring(1, rises ? shiftSpring : menuSpring))
      return
    }
    seen.set(withTiming(0, swapOut))
    const timer = setTimeout(
      () => {
        seen.set(0)
        grown.set(0)
        // Drawn with the next content, which the effect then brings.
        setShown(latest.current)
      },
      shownId === null ? 0 : swapOut.duration!,
    )
    return () => clearTimeout(timer)
  }, [nextId, shownId, rises, seen, grown])
  const motion = useAnimatedStyle(() => {
    const left = reduced ? 0 : 1 - grown.get()
    return {
      opacity: seen.get(),
      transform: [
        { translateY: rises ? left * shiftBy : 0 },
        { scale: rises ? 1 : 1 - (1 - menuScale) * left },
      ],
    }
  })
  return (
    <Animated.View pointerEvents={nextId === shownId ? 'box-none' : 'none'} style={[style, motion]}>
      {shown?.content}
    </Animated.View>
  )
}
