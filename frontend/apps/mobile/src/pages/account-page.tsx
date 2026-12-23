import { router } from 'expo-router'
import { AccountMenu } from '@/modules/account'
import { unsentAccountChanges } from '@/modules/tasks'
import { saveUnsavedInput } from '@/shared/lib/unsaved-input'

export function AccountPage() {
  return (
    <AccountMenu
      close={() => router.dismissTo('/')}
      saveInput={saveUnsavedInput}
      unsentChanges={unsentAccountChanges}
    />
  )
}
