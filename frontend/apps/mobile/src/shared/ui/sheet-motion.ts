import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  Keyboard,
  useWindowDimensions,
  type HostInstance,
  type LayoutChangeEvent,
} from 'react-native'
import { GestureStateManager, useNativeGesture, usePanGesture } from 'react-native-gesture-handler'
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
import type { Area } from './own-moves'
import { useStill } from './still'
import { useLeaving } from './window'

/** How long a sheet that opens with the keyboard waits for it before it comes by itself, in ms. */
const keyboardComes = 350
/** The same for one that leaves with it. */
const keyboardGoes = 200
/** How far a sheet is pulled, in points, or how fast it is let go, in points a second, to close. */
const pulledFar = 110
const letGoFast = 550

/** Whether nothing of a sheet is left on screen: it went by itself, or the finger threw it `pulled` points down. */
export function isGone(own: number, pulled: number, seen: number) {
  'worklet'
  return own < 0.002 || (pulled > 0 && pulled >= seen - 1)
}

/**
 * How a sheet stands and moves. Its panel is laid out from its top down, as high as its content up to the
 * room under `topGap`, and only shifts: whatever changes under its top, nothing jumps before the shift
 * begins. It stands on the bottom of the screen or on the keyboard; one with no more room above it stays,
 * and the keyboard covers its end, `overflow`: its footer shifts up by that, and its content scrolls there.
 *
 * It comes from under the screen and leaves the same way. One that opens with its field ready to type in,
 * `typesFirst`, comes on top of the keyboard, its end at the edge of it in every frame, and any sheet that is
 * closed over the keyboard leaves with it. On iPhone the keyboard tells its end once, inside the animation of the system, which then moves both as one; on Android
 * it tells every frame.
 *
 * The finger pulls the sheet down by its header, and by its content while that is at its start: let go,
 * it goes on with the speed of the finger, back or away. `onClose` may keep the sheet open, as over input
 * that could not be saved, and then the sheet comes back.
 */
export function useSheetMotion({
  panel,
  header,
  topGap,
  typesFirst,
  bar,
  scrolled,
  onClose,
}: {
  panel: RefObject<HostInstance | null>
  header: RefObject<HostInstance | null>
  /** How far from the top of the screen the highest sheet stays. */
  topGap: number
  typesFirst: boolean
  /**
   * The sheet is a row on the keyboard, so typing does not keep the finger from pulling it. Its header waits
   * behind the content, and slides out over it once the sheet is no row any more: the content stays where the
   * eye is.
   */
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
  /** How far the sheet came by itself, from 0 to 1. */
  const own = useSharedValue(instant ? 1 : 0)
  /** Whether it goes with the keyboard: up, until both are there, and down. */
  const follows = useSharedValue(typesFirst && !Keyboard.isVisible())
  const closing = useSharedValue(false)
  /**
   * The keyboard brings the sheet, which only fades in on top of it. It waits there from the start: on iPhone
   * the system moves it from where it stands as the keyboard starts.
   */
  const brought = useDerivedValue(
    () => follows.get() && !closing.get() && (progress.get() > 0 || own.get() === 0),
  )
  /** How far the keyboard stands over the home indicator, below which only one it brings is. */
  const risen = useDerivedValue(() => {
    const over = -keyboardHeight.get() - bottom
    return brought.get() ? over : Math.max(0, over)
  })
  const faded = useSharedValue(typesFirst && !instant ? 0 : 1)
  /** The finger let the sheet go away, so `pulled` takes it to the end. */
  const letGo = useSharedValue(false)
  /** How far the finger holds the sheet from its place, in points. */
  const pulled = useSharedValue(0)
  const pulledFrom = useSharedValue(0)
  /** How high the panel is, how high it was before, and how far it is on its way between them. */
  const height = useSharedValue(0)
  const lastHeight = useSharedValue(0)
  const grown = useSharedValue(1)
  /** How far the panel reaches up over the bottom of the screen. */
  const top = useDerivedValue(() => {
    const to = Math.min(height.get() + risen.get(), room)
    const from = Math.min(lastHeight.get() + risen.get(), room)
    return from + (to - from) * grown.get()
  })
  const [laidOut, setLaidOut] = useState(0)

  function layOut(next: number) {
    if (next === laidOut) return
    setLaidOut(next)
    lastHeight.set(top.get() - risen.get())
    height.set(next)
    if (laidOut === 0 || reduced || instant) return grown.set(1)
    grown.set(0)
    grown.set(withSpring(1, shiftSpring))
  }
  /** How far the header is behind the content. */
  const hidden = useSharedValue(0)
  const headerHeight = useRef(0)
  function layOutHeader(next: number) {
    if (headerHeight.current === next) return
    headerHeight.current = next
    if (bar) hidden.set(next)
  }
  const wasBar = useRef(bar)
  useEffect(() => {
    if (wasBar.current === bar) return
    wasBar.current = bar
    const to = bar ? headerHeight.current : 0
    hidden.set(reduced || instant ? to : withSpring(to, shiftSpring))
  }, [bar, reduced, hidden])
  // The keyboard may start to move before the panel tells its height by itself.
  useLayoutEffect(() => {
    header.current?.measure((_x, _y, _width, measured) => layOutHeader(measured))
    panel.current?.measure((_x, _y, _width, measured) => {
      if (measured > 0) layOut(measured)
    })
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const shown = useDerivedValue(() => {
    if (closing.get()) return follows.get() ? Math.min(own.get(), progress.get()) : own.get()
    return brought.get() ? progress.get() : own.get()
  })
  /** How far the sheet is still under its place by its own way, from 0 to 1. */
  const under = useDerivedValue(() => (brought.get() ? 0 : 1 - shown.get()))
  /** How much of the panel is seen over the bottom of the screen: not the header behind a row. */
  const seen = useDerivedValue(() => top.get() - hidden.get())
  useAnimatedReaction(
    () => brought.get() && progress.get() > 0,
    (starts, before) => {
      if (!starts || before) return
      own.set(1)
      faded.set(withTiming(1, fade))
    },
  )
  useAnimatedReaction(
    () => brought.get() && progress.get() >= 1,
    (there) => {
      if (there) follows.set(false)
    },
  )
  useAnimatedReaction(
    () =>
      // `own` goes to its end also after the keyboard, whose animation may still run when it tells its own.
      closing.get() && isGone(own.get(), letGo.get() ? pulled.get() : 0, seen.get()),
    (over, before) => {
      if (over && !before) scheduleOnRN(gone)
    },
  )

  useEffect(() => {
    if (instant) return
    const come = reduced ? withTiming(1, fade) : withSpring(1, sheetSpring)
    if (!follows.get()) return own.set(come)
    own.set(withDelay(keyboardComes, come))
    faded.set(withDelay(keyboardComes, withTiming(1, fade)))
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

  // Its own way and the one of the finger; the keyboard tells React itself.
  const arrived = useDerivedValue(() =>
    Math.abs(pulled.get()) < 1 ? Math.min(own.get(), grown.get()) : 0,
  )
  const still = useStill(arrived)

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
  // The scroll waits for it, or it would pull the content down in the sheet.
  const scroll = useNativeGesture({
    // As without gestures: what scrolls by itself in the content, as the wheel of a time, hears of the
    // finger at once and before the content does.
    delaysChildPressedState: false,
  })
  const ownMoves = useSharedValue<Area | null>(null)
  const byContent = usePanGesture({
    enabled: isAtStart,
    block: scroll,
    onTouchesDown: (event) => {
      'worklet'
      const area = ownMoves.get()
      const y = event.changedTouches[0]?.y ?? 0
      if (area !== null && y >= area.from && y <= area.to)
        GestureStateManager.fail(event.handlerTag)
    },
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
    const away = reduced ? 0 : under.get() * (seen.get() + bottom)
    return {
      transform: [{ translateY: room - top.get() + away + pulled.get() }],
    }
  })
  // On another view than the shift, which the system moves on iPhone.
  const visible = useAnimatedStyle(() => ({
    opacity: Math.min(faded.get(), reduced ? 1 - under.get() : 1),
  }))
  // It stands at the end of what is seen of the panel at once, whatever comes between it and the top.
  const footerPlace = useAnimatedStyle(() => ({
    transform: [{ translateY: top.get() - risen.get() - height.get() }],
  }))

  const headerPlace = useAnimatedStyle(() => ({ transform: [{ translateY: hidden.get() }] }))

  const keyboard = useKeyboard()
  const covers = keyboard.height > 0
  /** The keyboard has stood still for a moment. */
  const [settled, setSettled] = useState(false)
  if (settled && (keyboard.moves || !covers)) setSettled(false)
  useEffect(() => {
    if (keyboard.moves || !covers) return
    const timer = setTimeout(() => setSettled(true), 100)
    return () => clearTimeout(timer)
  }, [keyboard.moves, covers])
  /** The same as the shift of the footer once the keyboard is there; known as it starts to move. */
  const overflow = Math.max(0, laidOut + Math.max(0, keyboard.height - bottom) - room)
  return {
    room,
    laidOut,
    /** How much of the content the keyboard and the footer over it cover. */
    covered: covers && keyboard.moves ? overflow : 0,
    overflow: covers ? overflow : 0,
    /** By how much the scroll of the content is shorter, so that the caret is kept over the keyboard. */
    shorter: covers && !keyboard.moves ? overflow : 0,
    /**
     * By how much the content goes on after its end. It takes the place of `shorter` before that and a moment
     * after, or the scroll would lose its place in between.
     */
    longer: covers && !settled ? overflow : 0,
    byHeader,
    byContent,
    scroll,
    /** Where the content moves under the finger by itself while it is at its start, see `OwnMoves`. */
    ownMoves,
    still,
    dimmed,
    place,
    visible,
    footerPlace,
    headerPlace,
    onLayout: ({ nativeEvent }: LayoutChangeEvent) => layOut(nativeEvent.layout.height),
    onHeaderLayout: ({ nativeEvent }: LayoutChangeEvent) => layOutHeader(nativeEvent.layout.height),
  }
}
