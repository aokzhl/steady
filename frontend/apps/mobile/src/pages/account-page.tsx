import { router } from 'expo-router'
import { AccountMenu } from '@/modules/account'
import { saveTypedNames, unsentAccountChanges } from '@/modules/tasks'

const nameNotSaved = 'Название проекта не сохранено. Если сменить аккаунт, оно пропадёт.'

export function AccountPage() {
  return (
    <AccountMenu
      close={() => router.dismissTo('/')}
      saveInput={async () => ((await saveTypedNames()) ? null : nameNotSaved)}
      unsentChanges={unsentAccountChanges}
    />
  )
}
