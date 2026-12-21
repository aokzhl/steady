import { observer } from 'mobx-react-lite'
import { BarAction } from '@/shared/ui/top-bar'
import { accountStore } from '../model/account-store'

export const AccountAction = observer(function AccountAction({ onOpen }: { onOpen: () => void }) {
  if (!accountStore.ready) return null
  return (
    <BarAction
      label={accountStore.account ? 'Аккаунт' : 'Войти'}
      onPress={() => {
        void accountStore.restore()
        onOpen()
      }}
    />
  )
})
