import Check from 'lucide-react-native/icons/check'
import { Pressable, View } from 'react-native'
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

/** The square of a checkbox alone, for a row that is a checkbox as a whole. */
export function CheckboxSquare({ checked }: { checked: boolean }) {
  const colors = useColors()
  const size = dimensions['checkbox-touch']
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: checkboxRadius,
        borderWidth: 1.5,
        borderColor: checked ? colors.primary : colors['control-outline'],
        backgroundColor: checked ? colors.primary : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {checked && <Check size={size - 5} strokeWidth={3} color={colors['primary-foreground']} />}
    </View>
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
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: !!disabled }}
      testID={testID}
      disabled={disabled}
      onPress={() => onCheckedChange(!checked)}
      hitSlop={touchSlop}
      style={{
        width,
        minHeight: controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <CheckboxSquare checked={checked} />
    </Pressable>
  )
}
