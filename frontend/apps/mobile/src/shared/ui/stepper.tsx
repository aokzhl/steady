import Minus from 'lucide-react-native/icons/minus'
import Plus from 'lucide-react-native/icons/plus'
import { useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { dimensions, touchTarget, useColors } from './theme'

/** The whole number a text tells, from 1 to `most`; null for any other text. */
export function countOf(text: string, most: number): number | null {
  const count = /^\d+$/.test(text.trim()) ? Number(text) : 0
  return count >= 1 && count <= most ? count : null
}

/** A whole number from 1 to `most` between «−» and «+», typed as well; `text` is what is typed, valid or not. */
export function Stepper({
  label,
  text,
  most,
  testID,
  onChange,
}: {
  label: string
  text: string
  most: number
  /** The buttons have it with `-less` and `-more`. */
  testID: string
  onChange: (text: string) => void
}) {
  const colors = useColors()
  const [focused, setFocused] = useState(false)
  const count = countOf(text, most)
  const button = (name: string, by: 1 | -1) => {
    const Icon = by === 1 ? Plus : Minus
    const disabled = count === (by === 1 ? most : 1)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}: ${label}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        testID={testID + (by === 1 ? '-more' : '-less')}
        // From a text that is no such number it begins with the least one.
        onPress={() => onChange(String(count === null ? 1 : count + by))}
        style={({ pressed }) => ({
          width: touchTarget,
          height: touchTarget,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 8,
          backgroundColor: pressed ? colors.accent : 'transparent',
          opacity: disabled ? 0.4 : 1,
        })}
      >
        <Icon size={dimensions['icon-small']} color={colors.primary} />
      </Pressable>
    )
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 10,
        backgroundColor: colors.secondary,
      }}
    >
      {button('Уменьшить', -1)}
      <TextInput
        accessibilityLabel={label}
        testID={testID}
        value={text}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType="number-pad"
        maxLength={3}
        selectTextOnFocus
        maxFontSizeMultiplier={1.3}
        style={{
          minWidth: 40,
          height: 40,
          padding: 0,
          borderWidth: 1,
          borderRadius: 5,
          borderColor: count === null ? colors.destructive : focused ? colors.ring : 'transparent',
          backgroundColor: focused ? colors.popover : 'transparent',
          color: colors['secondary-foreground'],
          textAlign: 'center',
          fontSize: 16,
          fontWeight: '600',
          fontVariant: ['tabular-nums'],
        }}
      />
      {button('Увеличить', 1)}
    </View>
  )
}
