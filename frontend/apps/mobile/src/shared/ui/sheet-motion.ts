import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  Keyboard,
  useWindowDimensions,
  type HostInstance,
  type LayoutChangeEvent,
} from 'react-native'
import { usePanGesture } from 'react-native-gesture-handler'
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'
import {
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { fade, instant, sheetSpring, shiftSpring, useReducedMotion } from '@/shared/lib/motion'
import { useKeyboard } from '@/shared/lib/keyboard-shown'
import { useLeaving } from './window'

/** How long a sheet that opens with the keyboard waits for it before it comes by itself, in ms. */
const keyboardComes = 350
/** The same for one that leaves with it. */
const keyboardGoes = 200
/** How far a sheet is pulled, in points, or how fast it is let go, in points a second, to close. */
const pulledFar = 110
const letGoFast = 550

/**
 * How a sheet stands and moves. Its panel is laid out from its top down, as high as its content up to the
 * room under `topGap`, and only shifts: whatever changes under its top, nothing jumps before the shift
 * begins. It stands on the bottom of the screen or on the keyboard; one with no more room above it stays,
 * and the keyboard covers its end, `overflow`: its footer shifts up by that, and its content scrolls there.
 *
 * It comes from under the screen and leaves the same way. One that opens with its field ready to type in,
 * `typesFirst`, goes with the keyboard, and so does any sheet that is closed under it. On iPhone the
 * keyboard tells its end once, inside the animation of the system, which then moves both as one; on Android
 * it tells every frame.
 *
 * The finger pulls the sheet down by its header, and by its content while that is at its start: let go,
 * it goes on with the speed of the finger, back or away. `onClose` may keep the sheet open, as over input
 * that could not be saved, and then the sheet comes back.
 */
export function useSheetMotion({
  panel,
  topGap,
  typesFirst,
  bar,
  scrolled,
  onClose,
}: {
  panel: RefObject<HostInstance | null>
  /** How far from the top of the screen the highest sheet stays. */
  topGap: number
  typesFirst: boolean
  /** The sheet is a row on the keyboard, so typing does not keep the finger from pulling it. */
  bar: boolean
  /** How far the content is scrolled. */
  scrolled: SharedValue<number>
  onClose: () => unknown
}) {
  const reduced = useReducedMotion()
  const { leaving, gone } = useLeaving()
  const { bottom } = useSafeAreaInsets()
  const room = useWindowDimensions().height - topGap - bottom
  const { progress, height: keyboardHeight } = useReanimatedKeyboardAnimation()
  /** How far the keyboard stands over the home indicator. */
  const risen = useDerivedValue(() => Math.max(0, -keyboardHeight.get() - bottom))
  /** How far the sheet came by itself, from 0 to 1. */
  const own = useSharedValue(instant ? 1 : 0)
  /** Whether it goes with the keyboard: up, until both are there, and down. */
  const follows = useSharedValue(typesFirst && !Keyboard.isVisible())
  const closing = useSharedValue(false)
  /** The finger let the sheet go away, so `pulled` takes it to the end. */
  const letGo = useSharedValue(false)
  /** How far the finger holds the sheet from its place, in points. */
  const pulled = useSharedValue(0)
  const pulledFrom = useSharedValue(0)
  /** How high the panel is, on its way to a new height too. */
  const height = useSharedValue(0)
  const [laidOut, setLaidOut] = useState(0)

  function layOut(next: number) {
    if (next === laidOut) return
    setLaidOut(next)
    height.set(laidOut === 0 || reduced || instant ? next : withSpring(next, shiftSpring))
  }
  // The keyboard may start to move before the panel tells its height by itself.
  useLayoutEffect(() => {
    panel.current?.measure((_x, _y, _width, measured) => {
      if (measured > 0) layOut(measured)
    })
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const shown = useDerivedValue(() => {
    if (closing.get()) return follows.get() ? Math.min(own.get(), progress.get()) : own.get()
    return follows.get() ? Math.max(own.get(), progress.get()) : own.get()
  })
  /** How much of the sheet stands over the bottom of the screen. */
  const seen = useDerivedValue(() => Math.min(height.get() + risen.get(), room))
  useAnimatedReaction(
    () => !closing.get() && follows.get() && progress.get() >= 1,
    (together) => {
      if (!together) return
      own.set(1)
      follows.set(false)
    },
  )
  useAnimatedReaction(
    () =>
      // `own` goes to its end also after the keyboard, whose animation may still run when it tells its own.
      closing.get() && (own.get() < 0.002 || (letGo.get() && pulled.get() > seen.get())),
    (over, before) => {
      if (over && !before) scheduleOnRN(gone)
    },
  )

  useEffect(() => {
    if (instant) return
    const come = reduced ? withTiming(1, fade) : withSpring(1, sheetSpring)
    own.set(follows.get() ? withDelay(keyboardComes, come) : come)
    // Only as it opens: a change of the setting moves nothing.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const left = useRef(leaving)
  useEffect(() => {
    left.current = leaving
    if (!leaving) return
    follows.set(Keyboard.isVisible())
    closing.set(true)
    if (letGo.get()) return
    const go = reduced ? withTiming(0, fade) : withSpring(0, sheetSpring)
    own.set(follows.get() ? withDelay(keyboardGoes, go) : go)
  }, [leaving, reduced, follows, closing, letGo, own])

  async function close() {
    await onClose()
    // The owner takes the sheet away in its next drawing, if at all.
    setTimeout(() => {
      if (left.current) return
      letGo.set(false)
      pulled.set(withSpring(0, sheetSpring))
    }, 50)
  }

  function take() {
    'worklet'
    // The finger takes the sheet where it is, also on its way.
    pulledFrom.set(pulled.get() + (1 - own.get()) * (seen.get() + bottom))
    pulled.set(pulledFrom.get())
    own.set(1)
  }
  function pull(by: number) {
    'worklet'
    const to = pulledFrom.get() + by
    pulled.set(to < 0 ? to / 6 : to)
  }
  function letItGo(velocity: number) {
    'worklet'
    const away = velocity > letGoFast || (pulled.get() > pulledFar && velocity > -letGoFast)
    letGo.set(away)
    pulled.set(withSpring(away ? seen.get() + bottom : 0, { ...sheetSpring, velocity }))
    if (away) scheduleOnRN(close)
  }
  const byHeader = usePanGesture({
    activeOffsetY: [-8, 8],
    onActivate: () => {
      'worklet'
      take()
    },
    onUpdate: (event) => {
      'worklet'
      pull(event.translationY)
    },
    onDeactivate: (event) => {
      'worklet'
      letItGo(event.velocityY)
    },
  })
  const isAtStart = useDerivedValue(() => scrolled.get() <= 0 && (bar || risen.get() === 0))
  const byContent = usePanGesture({
    enabled: isAtStart,
    activeOffsetY: bar ? 12 : 8,
    failOffsetY: -8,
    failOffsetX: [-14, 14],
    onActivate: () => {
      'worklet'
      take()
    },
    onUpdate: (event) => {
      'worklet'
      pull(event.translationY)
    },
    onDeactivate: (event) => {
      'worklet'
      letItGo(event.velocityY)
    },
  })

  const dimmed = useAnimatedStyle(() => ({
    opacity:
      shown.get() * (1 - Math.min(1, Math.max(0, pulled.get()) / Math.max(1, seen.get() + bottom))),
  }))
  const place = useAnimatedStyle(() => {
    const away = reduced ? 0 : (1 - shown.get()) * (seen.get() + bottom)
    return {
      opacity: reduced ? shown.get() : 1,
      transform: [{ translateY: room - seen.get() + away + pulled.get() }],
    }
  })
  const footerPlace = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.max(0, height.get() + risen.get() - room) }],
  }))

  const keyboard = useKeyboard()
  /** The same as the shift of the footer once the keyboard is there; known as it starts to move. */
  const overflow = Math.max(0, laidOut + Math.max(0, keyboard.height - bottom) - room)
  return {
    room,
    laidOut,
    overflow: keyboard.height > 0 ? overflow : 0,
    keyboardMoves: keyboard.moves,
    byHeader,
    byContent,
    dimmed,
    place,
    footerPlace,
    onLayout: ({ nativeEvent }: LayoutChangeEvent) => layOut(nativeEvent.layout.height),
  }
}
