import { Activity, useEffect, useRef, useState, type ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { fade, instant, shiftBy, shiftSpring, swapOut, useReducedMotion } from '@/shared/lib/motion'

/**
 * The places of a screen, one at a time, over the bar that switches them. A tap moves the light of the bar
 * and takes the open place away at once; only then is the next one asked for with `onGo`, for building it
 * takes the time of many frames, and it comes from its side of the bar as soon as it is there.
 */
export function Places<Key extends string>({
  order,
  here,
  screens,
  forgotten,
  nav,
  onGo,
}: {
  /** The places as the bar has them. */
  order: readonly Key[]
  /** The open one; null while it is not known. */
  here: Key | null
  screens: Record<Key, ReactNode>
  /** The one that keeps nothing behind the others. */
  forgotten: Key
  nav: (current: Key | null, onChange: (next: Key) => void) => ReactNode
  onGo: (next: Key) => void
}) {
  /** Where a tap leads, until its owner knows it. */
  const [going, setGoing] = useState<Key | null>(null)
  const [shown, setShown] = useState(here)
  const [side, setSide] = useState(0)
  const target = going ?? here
  if (shown !== target && (instant || shown === null)) setShown(target)
  const go = useRef(onGo)
  useEffect(() => {
    go.current = onGo
  })
  useEffect(() => {
    if (target === shown) return
    const timer = setTimeout(() => {
      setSide(Math.sign(order.indexOf(target!) - order.indexOf(shown!)))
      setShown(target)
      setGoing(null)
      if (going !== null) go.current(going)
    }, swapOut.duration!)
    return () => clearTimeout(timer)
  }, [target, shown, going, order])
  return (
    <>
      <View style={{ flex: 1 }}>
        {order.map((key) => (
          <Place
            key={key}
            state={key !== shown ? 'away' : key === target ? 'open' : 'leaving'}
            side={side}
            forgotten={key === forgotten}
          >
            {screens[key]}
          </Place>
        ))}
      </View>
      {nav(target, (next) => {
        if (instant || next === here) {
          setGoing(null)
          onGo(next)
        } else setGoing(next)
      })}
    </>
  )
}

/**
 * One of the places. It is there from the first time on: away, it watches nothing and keeps its state and
 * its place, unless it is `forgotten` there.
 */
function Place({
  state,
  side,
  forgotten,
  children,
}: {
  state: 'open' | 'leaving' | 'away'
  /** Where it comes from: −1 is the start of the bar. */
  side: number
  forgotten: boolean
  children: ReactNode
}) {
  const reduced = useReducedMotion()
  const open = state === 'open'
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  /** Its owner may have taken the content away by the time it leaves. */
  const [last, setLast] = useState(children)
  if (open && last !== children) setLast(children)
  const visible = useSharedValue(instant ? 1 : 0)
  const left = useSharedValue(0)
  const from = useRef(side)
  useEffect(() => {
    from.current = side
  }, [side])
  useEffect(() => {
    if (instant) return
    if (!open) return visible.set(withTiming(0, swapOut))
    left.set(from.current)
    left.set(withSpring(0, shiftSpring))
    visible.set(withTiming(1, fade))
  }, [open, visible, left])
  const place = useAnimatedStyle(() => ({
    opacity: visible.get(),
    transform: [{ translateX: reduced ? 0 : left.get() * shiftBy }],
  }))
  if (!opened || (forgotten && state === 'away')) return null
  return (
    <Animated.View
      pointerEvents={open ? 'box-none' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      style={[StyleSheet.absoluteFill, place]}
    >
      <Activity mode={state === 'away' ? 'hidden' : 'visible'}>{open ? children : last}</Activity>
    </Animated.View>
  )
}
