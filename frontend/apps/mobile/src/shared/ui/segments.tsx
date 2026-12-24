import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { Pressable, Text, View, type HostInstance, type LayoutChangeEvent } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { instant, shiftSpring, useReducedMotion } from '@/shared/lib/motion'
import { spacing, touchTarget, typography, useColors } from './theme'

/** How high the phone mockups draw a choice; its touch target is the platform's. */
export const segmentHeight = 34

const raisedShadow = (color: string) => `0 1px 2px ${color}2E`

/**
 * One choice of `Segments`, or a control that stands among them, such as «Ещё ▾»: the chosen one is
 * raised.
 */
export function Segment({
  label,
  accessibilityLabel = label,
  chosen,
  expanded,
  icon,
  minWidth = touchTarget,
  maxTextScale,
  disabled = false,
  raised = true,
  testID,
  onPress,
  onLayout,
  ref,
}: {
  label: string
  accessibilityLabel?: string
  chosen: boolean
  /** Whether the menu it opens is shown, for one that is no choice itself. */
  expanded?: boolean
  icon?: ReactNode
  minWidth?: number
  /** How large the text grows at most, where the choices would leave the screen. */
  maxTextScale?: number | undefined
  disabled?: boolean
  /** Draws itself raised when it is chosen; `Segments` raises its own ones. */
  raised?: boolean
  testID?: string
  onPress: () => void
  onLayout?: (event: LayoutChangeEvent) => void
  ref?: Ref<HostInstance>
}) {
  const colors = useColors()
  return (
    <Pressable
      ref={ref}
      accessibilityRole={expanded === undefined ? 'radio' : 'button'}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={
        expanded === undefined
          ? { checked: chosen, disabled }
          : { selected: chosen, expanded, disabled }
      }
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      onLayout={onLayout}
      style={{ minWidth, minHeight: touchTarget, justifyContent: 'center' }}
    >
      {({ pressed }) => (
        <View
          style={{
            minHeight: segmentHeight,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing['space-1'],
            paddingHorizontal: 11,
            borderRadius: 10,
            backgroundColor:
              chosen && raised ? colors.card : pressed && !chosen ? colors.accent : 'transparent',
            boxShadow: chosen && raised ? raisedShadow(colors['shadow-color']) : undefined,
          }}
        >
          <Text
            maxFontSizeMultiplier={maxTextScale}
            style={{
              color: chosen ? colors.foreground : colors['muted-foreground'],
              fontSize: typography.label.size - 0.5,
              fontWeight: '500',
            }}
          >
            {label}
          </Text>
          {icon}
        </View>
      )}
    </Pressable>
  )
}

/** Choices of which one always holds, side by side on one surface, and `children` after them. */
export function Segments<Value extends string>({
  label,
  options,
  value,
  minWidth,
  maxTextScale,
  disabled = false,
  testID,
  onChange,
  children,
}: {
  label: string
  options: readonly { value: Value; name: string }[]
  value: Value
  minWidth?: number
  /** See `Segment`. */
  maxTextScale?: number
  disabled?: boolean
  /** Each choice has it with its value: `period-today`. */
  testID: string
  onChange: (value: Value) => void
  children?: ReactNode
}) {
  const colors = useColors()
  const [places, setPlaces] = useState<Partial<Record<Value, Spot>>>({})
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 1,
        paddingHorizontal: 2,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <View
        // The surface is drawn as high as the mockups draw it, inside the touch targets.
        style={{
          position: 'absolute',
          top: (touchTarget - segmentHeight) / 2 - 2,
          right: 0,
          bottom: (touchTarget - segmentHeight) / 2 - 2,
          left: 0,
          borderRadius: 12,
          backgroundColor: colors.secondary + '8C',
        }}
      />
      <Raised to={places[value] ?? null} />
      {options.map((option) => (
        <Segment
          key={option.value}
          label={option.name}
          chosen={option.value === value}
          testID={testID + '-' + option.value}
          disabled={disabled}
          // Until the place of the raised one is known, and in tests.
          raised={places[value] === undefined}
          onLayout={({ nativeEvent: { layout } }) =>
            setPlaces((all) => ({ ...all, [option.value]: { x: layout.x, width: layout.width } }))
          }
          maxTextScale={maxTextScale}
          {...(minWidth === undefined ? {} : { minWidth })}
          onPress={() => {
            if (option.value !== value) onChange(option.value)
          }}
        />
      ))}
      {children}
    </View>
  )
}

type Spot = { x: number; width: number }

/** The surface under the chosen one, which goes over to the next. */
function Raised({ to }: { to: Spot | null }) {
  const colors = useColors()
  const reduced = useReducedMotion()
  const left = useSharedValue(0)
  const width = useSharedValue(0)
  const placed = useRef(false)
  useEffect(() => {
    if (to === null) return
    const moves = placed.current && !reduced && !instant
    placed.current = true
    left.set(moves ? withSpring(to.x, shiftSpring) : to.x)
    width.set(moves ? withSpring(to.width, shiftSpring) : to.width)
  }, [to, reduced, left, width])
  const spot = useAnimatedStyle(() => ({
    width: width.get(),
    transform: [{ translateX: left.get() }],
  }))
  if (to === null) return null
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          top: (touchTarget - segmentHeight) / 2,
          left: 0,
          height: segmentHeight,
          borderRadius: 10,
          backgroundColor: colors.card,
          boxShadow: raisedShadow(colors['shadow-color']),
        },
        spot,
      ]}
    />
  )
}
