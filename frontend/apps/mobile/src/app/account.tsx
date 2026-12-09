import { router } from 'expo-router'
import { AccountMenu } from '../modules/account'

export default function AccountPage() {
  return <AccountMenu close={() => router.dismissTo('/today')} />
}
