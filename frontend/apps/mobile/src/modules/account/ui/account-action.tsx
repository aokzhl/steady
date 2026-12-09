import { observer } from 'mobx-react-lite'
import { Pressable, Text } from 'react-native'
import { useColors } from '@/shared/ui/theme'
import { accountStore } from '../model/account-store'

export const AccountAction = observer(function AccountAction({ onOpen }: { onOpen: () => void }) {
  const colors = useColors()
  if (!accountStore.ready) return null
  const label = accountStore.account ? 'Аккаунт' : 'Войти'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' }}
      onPress={() => {
        void accountStore.restore()
        onOpen()
      }}
    >
      <Text style={{ color: colors.primary }}>{label}</Text>
    </Pressable>
  )
})
