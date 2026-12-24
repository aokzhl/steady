import {
  createContext,
  Fragment,
  use,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
  type ReactNode,
} from 'react'
import { BackHandler, StyleSheet, View } from 'react-native'
import { KeyboardController } from 'react-native-keyboard-controller'
import { instant } from '@/shared/lib/motion'

/** After how long what does not tell that it is gone is taken away, in ms. */
const longestLeave = 1_500

type Shown = { content: ReactNode; onRequestClose: () => void }
type Entry = {
  id: string
  shown: Shown
  /** Its owner closed it, and it is still moving away. */
  leaving: boolean
  /** How many parts of it have to move away first. */
  holds: number
  timer?: ReturnType<typeof setTimeout>
}

/** How many windows of the app are there, those that are moving away too. */
let count = 0
const counting = new Set<() => void>()
function counted(change: 1 | -1) {
  count += change
  for (const listener of counting) listener()
}

/** The windows that are open, by their ids: one that is moving away is not. */
const opened = new Set<string>()

/**
 * What the system back does on a screen while `active`: `act` does it. A window over the screen closes
 * first, however late the screen drew itself, for the last one to listen is heard first.
 */
export function useScreenBack(active: boolean, act: () => void) {
  const latest = useRef(act)
  useEffect(() => {
    latest.current = act
  })
  useEffect(() => {
    if (!active) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (opened.size > 0) return false
      latest.current()
      return true
    })
    return () => back.remove()
  }, [active])
}

/** The windows of a screen in the order they were opened, the last on top. */
function createWindows() {
  let entries: readonly Entry[] = []
  const listeners = new Set<() => void>()
  const find = (id: string) => entries.find((entry) => entry.id === id)
  function put(next: readonly Entry[]) {
    entries = next
    for (const listener of listeners) listener()
  }
  /** Another object, so that what draws the entry sees the change. */
  const change = (id: string, part: Partial<Entry>) =>
    put(entries.map((entry) => (entry.id === id ? { ...entry, ...part } : entry)))
  function remove(id: string) {
    const entry = find(id)
    if (!entry) return
    clearTimeout(entry.timer)
    opened.delete(id)
    put(entries.filter((other) => other !== entry))
    counted(-1)
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    entries: () => entries,
    find,
    remove,
    /** Shows a window or what is new in it; one that was moving away comes back. */
    show(id: string, shown: Shown) {
      const entry = find(id)
      clearTimeout(entry?.timer)
      opened.add(id)
      if (entry) return change(id, { shown, leaving: false })
      counted(1)
      put([...entries, { id, shown, leaving: false, holds: 0 }])
    },
    leave(id: string) {
      const entry = find(id)
      if (!entry || entry.leaving) return
      if (entry.holds === 0) return remove(id)
      opened.delete(id)
      change(id, { leaving: true, timer: setTimeout(() => remove(id), longestLeave) })
    },
    hold(id: string) {
      const by = (change: 1 | -1) => {
        const entry = find(id)
        // It changes nothing on screen.
        if (entry) entry.holds += change
      }
      by(1)
      return () => by(-1)
    },
  }
}

type Windows = ReturnType<typeof createWindows>
const WindowsContext = createContext<Windows | null>(null)

/** What a `Window` draws knows of it. */
type Place = {
  leaving: boolean
  hold: () => () => void
  gone: () => void
  /** Whether a field in it has the focus. */
  types: () => boolean
}
const nowhere: Place = { leaving: false, hold: () => () => {}, gone() {}, types: () => false }
const PlaceContext = createContext<Place>(nowhere)

/** Whether this is drawn by a `Window`, a moment after its owner. */
export const useIsInWindow = () => use(PlaceContext) !== nowhere

/**
 * For what moves away before its window is gone: `leaving` tells that the window was closed, and the
 * content stays as it was drawn last until `gone` is called. The keyboard goes with the window whose field it
 * is for; that of another one stays.
 */
export function useLeaving() {
  const { leaving, hold, gone, types } = use(PlaceContext)
  useLayoutEffect(() => (instant ? undefined : hold()), [hold])
  useEffect(() => {
    if (!leaving || !types()) return
    // Once the window has drawn itself as leaving: a drawing of React in the same moment would keep it from
    // joining the animation of the system.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        // Another window may have taken the focus meanwhile.
        if (types()) void KeyboardController.dismiss()
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [types, leaving])
  return { leaving, gone }
}

function Slot({ windows, entry, covered }: { windows: Windows; entry: Entry; covered: boolean }) {
  const { id, leaving } = entry
  const hold = useCallback(() => windows.hold(id), [windows, id])
  const gone = useCallback(() => {
    if (windows.find(id)?.leaving) windows.remove(id)
  }, [windows, id])
  const focused = useRef(false)
  const types = useCallback(() => focused.current, [])
  const place = useMemo(() => ({ leaving, hold, gone, types }), [leaving, hold, gone, types])
  return (
    <View
      collapsable={false}
      onFocusCapture={() => {
        focused.current = true
      }}
      onBlurCapture={() => {
        focused.current = false
      }}
      pointerEvents={leaving ? 'none' : 'box-none'}
      accessibilityElementsHidden={covered || leaving}
      importantForAccessibility={covered || leaving ? 'no-hide-descendants' : 'auto'}
      style={StyleSheet.absoluteFill}
    >
      <PlaceContext value={place}>{entry.shown.content}</PlaceContext>
    </View>
  )
}

/**
 * Where the windows of the screen inside it stand: over all of it, in the window of the app. A `Modal`
 * would be a window of its own, which takes the keyboard away from the one under it and lets nothing
 * be touched until the system has closed it. While `active`, the system back closes the last one.
 */
export function WindowHost({ active, children }: PropsWithChildren<{ active: boolean }>) {
  const [windows] = useState(createWindows)
  const entries = useSyncExternalStore(windows.subscribe, windows.entries)
  const open = entries.filter(({ leaving }) => !leaving)
  const top = open.at(-1)?.id ?? null
  useEffect(() => {
    if (!active || top === null) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      windows.find(top)?.shown.onRequestClose()
      return true
    })
    return () => back.remove()
  }, [active, windows, top])
  // The next screen of the app starts without the ones of this.
  useEffect(() => () => windows.entries().forEach(({ id }) => windows.remove(id)), [windows])
  return (
    <WindowsContext value={windows}>
      <View
        collapsable={false}
        accessibilityElementsHidden={top !== null}
        importantForAccessibility={top === null ? 'auto' : 'no-hide-descendants'}
        style={{ flex: 1 }}
      >
        {children}
      </View>
      {entries.map((entry) => (
        <Slot key={entry.id} windows={windows} entry={entry} covered={entry.id !== top} />
      ))}
    </WindowsContext>
  )
}

/**
 * A sheet, a menu or a screen over the others. Its content is drawn by the `WindowHost` around, so a
 * field in it has to keep what is typed by itself until its owner has it: see `Input`.
 */
export function Window({
  onRequestClose,
  children,
}: PropsWithChildren<{
  /** The system back. */
  onRequestClose: () => void
}>) {
  const windows = use(WindowsContext)
  // One that was opened from another leaves with it.
  const { leaving } = use(PlaceContext)
  const id = useId()
  // Each time it is drawn, before the screen shows it.
  useLayoutEffect(() => {
    if (leaving) windows?.leave(id)
    else windows?.show(id, { content: children, onRequestClose })
  })
  useLayoutEffect(() => () => windows?.leave(id), [windows, id])
  useEffect(() => {
    if (windows) return
    counted(1)
    return () => counted(-1)
  }, [windows])
  return windows ? null : <Fragment>{children}</Fragment>
}

/** Whether no `Window` is open. What opens by itself, as a `Modal` of its own, waits for it. */
export const useNoWindows = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      counting.add(listener)
      return () => void counting.delete(listener)
    },
    () => count === 0,
  )
