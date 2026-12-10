import { router } from 'expo-router'
import { AccountMenu } from '@/modules/account'
import { unsentAccountChanges } from '@/modules/tasks'

export function AccountPage() {
  return (
    <AccountMenu close={() => router.dismissTo('/today')} unsentChanges={unsentAccountChanges} />
  )
}
