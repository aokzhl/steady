import Check from 'lucide-react-native/icons/check'
import { Pressable, View } from 'react-native'
import { checkboxRadius, dimensions, touchTarget, useColors } from './theme'

type CheckboxProps = {
  /** The accessible name; the square itself shows no text. */
  label: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  testID?: string
}

/**
 * The square checkbox of variant A on both platforms. Expo UI's checkbox renders a switch on
 * iOS, so this one draws the token square itself inside a full touch target.
 */
export function Checkbox({ label, checked, onCheckedChange, disabled, testID }: CheckboxProps) {
  const colors = useColors()
  const size = dimensions['checkbox-touch']
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: !!disabled }}
      testID={testID}
      disabled={disabled}
      hitSlop={4}
      onPress={() => onCheckedChange(!checked)}
      style={{
        width: touchTarget - 4,
        minHeight: touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.5 : 1,
      }}
    >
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
    </Pressable>
  )
}
