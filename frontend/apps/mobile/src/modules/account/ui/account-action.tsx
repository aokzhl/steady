import { observer } from 'mobx-react-lite'
import CircleUser from 'lucide-react-native/icons/circle-user-round'
import { BarIcon } from '@/shared/ui/top-bar'
import { accountStore } from '../model/account-store'

/** The account in the top bar: an icon, so that it has room beside «Поиск». */
export const AccountAction = observer(function AccountAction({ onOpen }: { onOpen: () => void }) {
  if (!accountStore.ready) return null
  return (
    <BarIcon
      icon={CircleUser}
      label={accountStore.account ? 'Аккаунт' : 'Войти'}
      onPress={() => {
        void accountStore.restore()
        onOpen()
      }}
    />
  )
})
