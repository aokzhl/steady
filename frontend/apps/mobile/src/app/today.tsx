import { observer } from 'mobx-react-lite'
import { router, Stack, usePathname } from 'expo-router'
import { useEffect } from 'react'
import { Pressable, Text } from 'react-native'
import { accountStore } from '../modules/account'
import { DemoTaskProvider, TodayTasks } from '../modules/tasks'
import { Screen } from '../ui/screen'
import { Action } from '../ui/action'
import { useColors } from '../ui/theme'

const AccountAction = observer(function AccountAction() {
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
        router.push('/account')
      }}
    >
      <Text style={{ color: colors.primary }}>{label}</Text>
    </Pressable>
  )
})

export default observer(function TodayPage() {
  const owner = accountStore.account?.id ?? 'guest'
  const pathname = usePathname()
  const needsSignIn = accountStore.needsSignIn
  useEffect(() => {
    if (needsSignIn && pathname === '/today') router.push('/account')
  }, [needsSignIn, pathname])
  return (
    <Screen title="Сегодня">
      <Stack.Screen options={{ headerRight: () => <AccountAction /> }} />
      {!accountStore.ready && accountStore.error ? (
        <Action label="Повторить проверку аккаунта" onPress={() => void accountStore.restore()} />
      ) : null}
      {accountStore.ready && (
        <DemoTaskProvider key={owner} owner={owner}>
          <TodayTasks />
        </DemoTaskProvider>
      )}
    </Screen>
  )
})
