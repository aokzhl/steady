import { useSyncExternalStore } from 'react'
import { AccessibilityInfo } from 'react-native'
import {
  Easing,
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  type WithSpringConfig,
  type WithTimingConfig,
} from 'react-native-reanimated'

/**
 * How things move («Движение» of `docs/design/steady-design-system.md`): the calm variant of the
 * prototype `design/steady-focus/motion/iphone.html`, with the lively check mark. All of it runs on
 * the UI thread, and a spring that is given another end goes on from where it is, with its speed.
 */

/** Tests and the flows of `mobile:smoke` show the end of every movement at once. */
export const instant: boolean = process.env.EXPO_PUBLIC_STEADY_STILL === '1'

/** A spring as Apple describes it: how long it seems to last, in seconds, and its bounce. */
const spring = (duration: number, bounce = 0): WithSpringConfig => {
  const speed = (2 * Math.PI) / duration
  // The rest of the way is under a tenth of a point there, and what waits for the end goes on.
  return {
    mass: 1,
    stiffness: speed ** 2,
    damping: 2 * (1 - bounce) * speed,
    energyThreshold: 1e-7,
  }
}

/** For what fades and is drawn, which stays with less motion too; a spring then ends at once. */
const timing = (duration: number): WithTimingConfig => ({
  duration,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
})

/** A shift, a disclosure and the highlight of what is chosen. */
export const shiftSpring = spring(0.32)
/** A sheet and the drawer. */
export const sheetSpring = spring(0.42)
/** A menu that grows from its button. */
export const menuSpring = spring(0.24)
/** The check mark. */
export const checkSpring = spring(0.42, 0.45)

export const fade = timing(170)
/** What stood in the place of something else is gone before that comes. */
export const swapOut = timing(70)
export const menuOut = timing(120)
export const pressing = timing(140)
export const checkDraw = timing(230)
export const strike = timing(320)
/** The square of the check mark is there before the mark is drawn in it. */
export const checkDelay = 70

/** The light on a new row. */
export const glowing = { stays: 360, goes: timing(830) }

/** How small a menu starts, a pressed button gets, and the check mark starts. */
export const menuScale = 0.96
export const pressScale = 0.98
export const checkScale = 0.72
/** How far what changes its place in the same frame comes from, in points. */
export const shiftBy = 14

/** What comes, goes and makes room among a few others, as the buttons of the session. */
export const coming = FadeIn.delay(swapOut.duration!)
  .duration(fade.duration!)
  .reduceMotion(ReduceMotion.Never)
export const going = FadeOut.duration(swapOut.duration!).reduceMotion(ReduceMotion.Never)
export const makingRoom = LinearTransition.springify()
  .mass(shiftSpring.mass!)
  .stiffness(shiftSpring.stiffness!)
  .damping(shiftSpring.damping!)

let reduced = false
const listeners = new Set<() => void>()
const change = (next: boolean) => {
  if (next === reduced) return
  reduced = next
  for (const listener of listeners) listener()
}
void AccessibilityInfo.isReduceMotionEnabled().then(change)
AccessibilityInfo.addEventListener('reduceMotionChanged', change)

/** Whether the user asked the system for less motion: nothing shifts or scales then, it only fades. */
export const useReducedMotion = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    () => reduced,
  )
