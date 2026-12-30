import { useEffect, useState } from 'react'
import { Platform, Text, View, type TextLayoutEvent, type TextProps } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated'
import { checkDelay, instant, strike, useReducedMotion } from '@/shared/lib/motion'
import { useColors } from './theme'

type Line = TextLayoutEvent['nativeEvent']['lines'][number]

/** Where a line of the text is struck through. */
const across = ({ x, y, width, ascender, xHeight }: Line) => ({
  ...{ position: 'absolute' as const, left: x, top: y + ascender - xHeight / 2, width, height: 1 },
})

/**
 * A value that goes, struck through from the first. React Native on Android leaves the line of the system out when it
 * draws a text anew whose size stays, as when the one beside it changes (0.88), so there it is drawn apart.
 */
export function GoneText({ style, ...props }: TextProps) {
  const colors = useColors()
  const [lines, setLines] = useState<readonly Line[]>([])
  if (Platform.OS !== 'android')
    return <Text {...props} style={[style, { textDecorationLine: 'line-through' }]} />
  return (
    <View style={{ flexShrink: 1 }}>
      <Text
        {...props}
        onTextLayout={({ nativeEvent }) => setLines(nativeEvent.lines)}
        style={style}
      />
      {lines.map((line, index) => (
        <View
          // The lines have no other name.
          key={index}
          pointerEvents="none"
          style={{ ...across(line), backgroundColor: colors['muted-foreground'] }}
        />
      ))}
    </View>
  )
}

/**
 * The title of what can be done: then it is muted and struck through. The line is drawn as that happens on
 * screen, over one line of the text after another; before and after it is the one of the system. `asked` is
 * what the user has just asked for, see `useAsked`.
 */
export function StruckText({
  struck,
  asked,
  style,
  children,
  ...props
}: TextProps & { struck: boolean; asked: boolean | null }) {
  const reduced = useReducedMotion()
  const [before, setBefore] = useState(struck)
  const [draws, setDraws] = useState(false)
  const [lines, setLines] = useState<readonly Line[]>([])
  if (before !== struck) {
    setBefore(struck)
    setDraws(struck && asked === true && !instant && !reduced)
    setLines([])
  }
  useEffect(() => {
    if (!draws) return
    const timer = setTimeout(() => setDraws(false), checkDelay + strike.duration! + 50)
    return () => clearTimeout(timer)
  }, [draws])
  return (
    <View>
      <Text
        {...props}
        // Its lines are told only as it is laid out.
        key={draws ? 'draws' : 'still'}
        {...(draws
          ? { onTextLayout: ({ nativeEvent }: TextLayoutEvent) => setLines(nativeEvent.lines) }
          : {})}
        style={[style, { textDecorationLine: struck && !draws ? 'line-through' : 'none' }]}
      >
        {children}
      </Text>
      {draws && lines.length > 0 && <Strokes lines={lines} />}
    </View>
  )
}

function Strokes({ lines }: { lines: readonly Line[] }) {
  const drawn = useSharedValue(0)
  useEffect(() => {
    drawn.set(withDelay(checkDelay, withTiming(1, strike)))
  }, [drawn])
  const whole = lines.reduce((sum, { width }) => sum + width, 0)
  return lines.map((line, index) => (
    <Stroke
      // The lines have no other name.
      key={index}
      line={line}
      start={lines.slice(0, index).reduce((sum, { width }) => sum + width, 0)}
      whole={whole}
      drawn={drawn}
    />
  ))
}

function Stroke({
  line,
  start,
  whole,
  drawn,
}: {
  line: Line
  /** How much of the `whole` width of the lines is before it. */
  start: number
  whole: number
  drawn: { get: () => number }
}) {
  const colors = useColors()
  const part = useAnimatedStyle(() => ({
    transform: [
      { scaleX: Math.min(1, Math.max(0, (drawn.get() * whole - start) / Math.max(1, line.width))) },
    ],
  }))
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          ...across(line),
          transformOrigin: 'left',
          backgroundColor: colors['muted-foreground'],
        },
        part,
      ]}
    />
  )
}
