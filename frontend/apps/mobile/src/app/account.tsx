import { router } from 'expo-router'
import { AccountMenu } from '@/modules/account'

export function AccountPage() {
  return <AccountMenu close={() => router.dismissTo('/today')} />
}

export default AccountPage
