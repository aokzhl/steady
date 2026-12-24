import Check from 'lucide-react-native/icons/check'
import { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'
import {
  checkDelay,
  checkDraw,
  checkScale,
  checkSpring,
  fade,
  instant,
  swapOut,
  useReducedMotion,
} from '@/shared/lib/motion'
import { checkboxRadius, controlHeight, dimensions, touchSlop, useColors } from './theme'

type CheckboxProps = {
  /** The accessible name; the square itself shows no text. */
  label: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  /** How wide its column is, where the mockups draw something beside it. */
  width?: number | undefined
  testID?: string
}

const size = dimensions['checkbox-touch']

/**
 * What the user has just asked a mark for, by tapping it: the mark that comes as it was asked for is theirs,
 * and moves. One that another device made only stands there.
 */
export function useAsked() {
  return useState<boolean | null>(null)
}

/** The square of a checkbox alone, for a row that is a checkbox as a whole; see `useAsked`. */
export function CheckboxSquare({
  checked,
  asked = null,
}: {
  checked: boolean
  asked?: boolean | null
}) {
  const colors = useColors()
  // Most of a list never changes, so only a mark made here gets what moves it.
  const [before, setBefore] = useState(checked)
  const [moves, setMoves] = useState(false)
  if (before !== checked) {
    setBefore(checked)
    setMoves(asked === checked && !instant)
  }
  const filled = checked && !moves
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: checkboxRadius,
        borderWidth: 1.5,
        borderColor: filled ? colors.primary : colors['control-outline'],
        backgroundColor: filled ? colors.primary : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {filled && <Check size={size - 5} strokeWidth={3} color={colors['primary-foreground']} />}
      {moves && <Mark checked={checked} />}
    </View>
  )
}

/** The way of the pen in the check mark, in a square of 24, and how long it is. */
const mark = 'M20 6 9 17l-5-5'
const markLength = 22.7
const AnimatedPath = Animated.createAnimatedComponent(Path)

/** The mark over the empty square: it springs up and draws itself, and goes at once. */
function Mark({ checked }: { checked: boolean }) {
  const colors = useColors()
  const reduced = useReducedMotion()
  const filled = useSharedValue(checked ? 0 : 1)
  const drawn = useSharedValue(checked ? 0 : 1)
  const scale = useSharedValue(1)
  useEffect(() => {
    filled.set(withTiming(checked ? 1 : 0, fade))
    if (!checked) return drawn.set(withTiming(0, swapOut))
    drawn.set(reduced ? 1 : withDelay(checkDelay, withTiming(1, checkDraw)))
    if (reduced) return
    scale.set(checkScale)
    scale.set(withSpring(1, checkSpring))
  }, [checked, reduced, filled, drawn, scale])
  const square = useAnimatedStyle(() => ({
    opacity: filled.get(),
    transform: [{ scale: scale.get() }],
  }))
  const pen = useAnimatedProps(() => ({ strokeDashoffset: markLength * (1 - drawn.get()) }))
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: checkboxRadius,
          backgroundColor: colors.primary,
        },
        square,
      ]}
    >
      <Svg width={size - 5} height={size - 5} viewBox="0 0 24 24" fill="none">
        <AnimatedPath
          d={mark}
          stroke={colors['primary-foreground']}
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={[markLength, markLength]}
          animatedProps={pen}
        />
      </Svg>
    </Animated.View>
  )
}

/**
 * The square checkbox of variant A on both platforms. Expo UI's checkbox renders a switch on
 * iOS, so this one draws the token square itself. Its column is as wide as the mockups draw it,
 * and its touch target still reaches the platform's.
 */
export function Checkbox({
  label,
  checked,
  onCheckedChange,
  disabled,
  width = controlHeight,
  testID,
}: CheckboxProps) {
  const [asked, ask] = useAsked()
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: !!disabled }}
      testID={testID}
      disabled={disabled}
      onPress={() => {
        ask(!checked)
        onCheckedChange(!checked)
      }}
      hitSlop={touchSlop}
      style={{
        width,
        minHeight: controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <CheckboxSquare checked={checked} asked={asked} />
    </Pressable>
  )
}
