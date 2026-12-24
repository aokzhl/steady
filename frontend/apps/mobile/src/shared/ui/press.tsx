import { useState } from 'react'
import { Pressable, type HostInstance, type PressableProps } from 'react-native'
import type { Ref } from 'react'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { pressing, pressScale, useReducedMotion } from '@/shared/lib/motion'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

/** A `Pressable` for a button: it gives in a little under the finger. */
export function Press({
  style,
  onPressIn,
  onPressOut,
  ...props
}: PressableProps & { ref?: Ref<HostInstance> | undefined }) {
  const reduced = useReducedMotion()
  const [pressed, setPressed] = useState(false)
  const held = useSharedValue(0)
  const given = useAnimatedStyle(() => ({
    transform: [{ scale: reduced ? 1 : 1 - (1 - pressScale) * held.get() }],
  }))
  return (
    <AnimatedPressable
      {...props}
      onPressIn={(event) => {
        setPressed(true)
        held.set(withTiming(1, pressing))
        onPressIn?.(event)
      }}
      onPressOut={(event) => {
        setPressed(false)
        held.set(withTiming(0, pressing))
        onPressOut?.(event)
      }}
      style={[typeof style === 'function' ? style({ pressed }) : style, given]}
    />
  )
}
