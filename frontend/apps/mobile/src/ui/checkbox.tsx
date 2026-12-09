import { Checkbox, Host } from '@expo/ui'
import { Pressable, View } from 'react-native'
import { useColors } from './theme'

type CheckFieldProps = {
  label: string
  value: boolean
  onValueChange: (value: boolean) => void
}

export function CheckField({ label, value, onValueChange }: CheckFieldProps) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: value }}
      onPress={() => onValueChange(!value)}
      style={{ minHeight: 48, justifyContent: 'center' }}
    >
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Host matchContents={{ vertical: true }} seedColor={colors.primary}>
          <Checkbox value={value} label={label} onValueChange={onValueChange} />
        </Host>
      </View>
    </Pressable>
  )
}
