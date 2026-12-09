import { Button, Host, type ButtonProps } from '@expo/ui'
import { useColors } from './theme'

export function Action(
  props: Pick<ButtonProps, 'label' | 'onPress' | 'variant' | 'testID' | 'disabled'>,
) {
  const colors = useColors()
  return (
    <Host matchContents={{ vertical: true }} seedColor={colors.primary}>
      <Button {...props} />
    </Host>
  )
}
