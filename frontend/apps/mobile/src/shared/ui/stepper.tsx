import Minus from 'lucide-react-native/icons/minus'
import Plus from 'lucide-react-native/icons/plus'
import { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Input } from './input'
import { dimensions, touchTarget, useColors } from './theme'

/** A whole number within `limits` between «−» and «+», typed as well; `text` is what is typed, valid or not. */
export function Stepper({
  label,
  text,
  limits: [least, most],
  testID,
  onChange,
}: {
  label: string
  text: string
  limits: readonly [least: number, most: number]
  /** The buttons have it with `-less` and `-more`. */
  testID: string
  onChange: (text: string) => void
}) {
  const colors = useColors()
  const [focused, setFocused] = useState(false)
  const typed = /^\d+$/.test(text.trim()) ? Number(text) : NaN
  /** The limit a wrong number is next to. */
  const nearest = typed > most ? most : least
  const count = typed >= least && typed <= most ? typed : null
  const button = (name: string, by: 1 | -1) => {
    const Icon = by === 1 ? Plus : Minus
    const disabled = count === (by === 1 ? most : least)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}: ${label}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        testID={testID + (by === 1 ? '-more' : '-less')}
        onPress={() => onChange(String(count === null ? nearest : count + by))}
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
      <Input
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
