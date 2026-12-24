import {
  Children,
  createContext,
  isValidElement,
  memo,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type PropsWithChildren,
  type ReactNode,
} from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { fade, glowing, instant, shiftSpring, useReducedMotion } from '@/shared/lib/motion'
import { useColors } from './theme'

const FoldContext = createContext<{ staysFor: (ms: number) => void }>({ staysFor() {} })

/** For what has to be seen to its end before the fold around it closes, as the check mark of a row. */
export const useStaying = () => use(FoldContext).staysFor

/**
 * Shows its content or hides it by its height, and what is under it moves along. The content is there only
 * while something of it is seen, and stays as it was drawn last while it goes. `appears` opens it anew as it
 * comes on screen, with `glows` to tell the new one among the others.
 */
export function Fold({
  open,
  appears = false,
  glows = false,
  onShut,
  children,
}: PropsWithChildren<{
  open: boolean
  appears?: boolean
  glows?: boolean
  /** Nothing of the content is seen any more. */
  onShut?: () => void
}>) {
  const reduced = useReducedMotion()
  const [drawn, setDrawn] = useState(open)
  if (open && !drawn) setDrawn(true)
  /** The content to go with: its owner may have none by then. */
  const [last, setLast] = useState(children)
  if (open && last !== children) setLast(children)
  const starts = appears && !instant
  /** How much of its height is seen. A list has many folds that never move, so each has little of its own. */
  const ratio = useSharedValue(open && !starts ? 1 : 0)
  const height = useSharedValue(0)
  /** Whether it is open already or on its way there, and how high its content is. */
  const place = useRef({ opened: open && !starts, height: 0 })
  const stays = useRef(0)
  const [context] = useState(() => ({
    staysFor(ms: number) {
      stays.current = Date.now() + ms
    },
  }))
  function unfold() {
    place.current.opened = true
    height.set(place.current.height)
    ratio.set(reduced ? withTiming(1, fade) : withSpring(1, shiftSpring))
  }
  const shut = useRef(onShut)
  useEffect(() => {
    shut.current = onShut
  })
  useEffect(() => {
    const now = place.current
    if (open) {
      // One that comes back before it was shut; else its content is still to be laid out.
      if (!now.opened && now.height > 0) unfold()
      return
    }
    if (!drawn) return
    now.opened = false
    const end = () => {
      now.height = 0
      setDrawn(false)
      shut.current?.()
    }
    if (instant) return end()
    const wait = Math.max(0, stays.current - Date.now())
    height.set(now.height)
    ratio.set(withDelay(wait, reduced ? withTiming(0, fade) : withSpring(0, shiftSpring)))
    const timer = setTimeout(end, wait + foldLasts)
    return () => clearTimeout(timer)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [open, drawn])
  const seen = useAnimatedStyle(() => {
    const part = ratio.get()
    return {
      height: part >= 0.999 ? 'auto' : reduced ? height.get() : height.get() * part,
      opacity: part,
    }
  })
  if (!open && !drawn) return null
  return (
    <Animated.View
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      style={[{ overflow: 'hidden' }, seen]}
    >
      {starts && glows && <Glow />}
      <View
        collapsable={false}
        onLayout={({ nativeEvent }) => {
          place.current.height = nativeEvent.layout.height
          if (open && !place.current.opened) unfold()
        }}
      >
        <FoldContext value={context}>{open ? children : last}</FoldContext>
      </View>
    </Animated.View>
  )
}

/** The light on a new row, which goes out by itself. */
function Glow() {
  const colors = useColors()
  const light = useSharedValue(1)
  useEffect(() => {
    light.set(withDelay(glowing.stays, withTiming(0, glowing.goes)))
  }, [light])
  const lit = useAnimatedStyle(() => ({ opacity: light.get() }))
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { borderRadius: 10, backgroundColor: colors.active }, lit]}
    />
  )
}

/** After how long nothing is seen of a fold that closes, in ms. */
const foldLasts = 450

/** More rows than these do not move one by one: the list has another content. */
const mostMoving = 6

type Item = { key: string; element: ReactNode; leaves: boolean; appears: boolean }

/**
 * Rows by their keys: one that comes later opens among the others, and one that is gone closes first.
 * `Between` stands before each but the first. A list may have hundreds: only the ones that changed are drawn.
 */
export function FoldingRows({
  between: Between,
  glows = false,
  children,
}: PropsWithChildren<{ between?: ComponentType; glows?: boolean }>) {
  const next = Children.toArray(children).map((element, index) => ({
    key: isValidElement(element) && element.key !== null ? element.key : String(index),
    element,
  }))
  const [items, setItems] = useState<readonly Item[]>(() =>
    next.map((item) => ({ ...item, leaves: false, appears: false })),
  )
  const [drawn, setDrawn] = useState(children)
  let shown = items
  if (drawn !== children) {
    setDrawn(children)
    shown = merged(items, next)
    setItems(shown)
  }
  const onShut = useCallback(
    (key: string) => setItems((all) => all.filter((item) => item.key !== key || !item.leaves)),
    [],
  )
  return shown.map(({ key, ...item }, index) => (
    <Row key={key} {...item} name={key} glows={glows} onShut={onShut}>
      {index > 0 && Between ? Between : null}
    </Row>
  ))
}

type RowProps = Omit<Item, 'key'> & {
  name: string
  glows: boolean
  /** What stands before it. */
  children: ComponentType | null
  onShut: (key: string) => void
}

/** Whether two elements draw the same: their owner makes them anew each time it draws itself. */
function isSame(a: ReactNode, b: ReactNode) {
  if (a === b) return true
  if (!isValidElement<object>(a) || !isValidElement<object>(b) || a.type !== b.type) return false
  const [before, after] = [Object.entries(a.props), new Map(Object.entries(b.props))]
  return (
    before.length === after.size &&
    before.every(([name, value]) => after.has(name) && Object.is(after.get(name), value))
  )
}

const Row = memo(
  function Row({ name, element, leaves, appears, glows, children: Before, onShut }: RowProps) {
    return (
      <Fold open={!leaves} appears={appears} glows={glows} onShut={() => onShut(name)}>
        {Before && <Before />}
        {element}
      </Fold>
    )
  },
  ({ element: before, ...a }, { element: after, ...b }) =>
    isSame(before, after) &&
    a.leaves === b.leaves &&
    a.appears === b.appears &&
    a.children === b.children,
)

/** The rows of `next` with the ones that are still going, each after the row it stood after. */
function merged(
  items: readonly Item[],
  next: readonly Pick<Item, 'key' | 'element'>[],
): readonly Item[] {
  const before = new Map(items.map((item) => [item.key, item]))
  const now = new Set(next.map(({ key }) => key))
  const gone = items.filter(({ key }) => !now.has(key))
  const come = next.filter(({ key }) => !before.has(key))
  const moves =
    !instant &&
    gone.filter(({ leaves }) => !leaves).length <= mostMoving &&
    come.length <= mostMoving
  const rows: Item[] = next.map(({ key, element }) => {
    const known = before.get(key)
    return { key, element, leaves: false, appears: known ? known.appears : moves }
  })
  if (!moves) return rows
  let previous: string | null = null
  for (const item of items) {
    if (!now.has(item.key)) {
      const at: number = previous === null ? 0 : rows.findIndex(({ key }) => key === previous) + 1
      rows.splice(at, 0, { ...item, leaves: true })
    }
    previous = item.key
  }
  return rows
}
