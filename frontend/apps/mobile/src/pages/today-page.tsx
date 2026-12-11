import { observer } from 'mobx-react-lite'
import { router, Stack, usePathname } from 'expo-router'
import { useEffect } from 'react'
import { AccountAction, accountStore } from '@/modules/account'
import { TodayTasks } from '@/modules/tasks'
import { Screen } from '@/shared/ui/screen'
import { Action } from '@/shared/ui/action'

export const TodayPage = observer(function TodayPage() {
  const owner = accountStore.workspaceOwner
  const pathname = usePathname()
  const needsSignIn = accountStore.needsSignIn
  useEffect(() => {
    if (needsSignIn && pathname === '/today') router.push('/account')
  }, [needsSignIn, pathname])
  return (
    <Screen title="Сегодня">
      <Stack.Screen
        options={{ headerRight: () => <AccountAction onOpen={() => router.push('/account')} /> }}
      />
      {!accountStore.ready && accountStore.checkError ? (
        <Action
          label="Повторить проверку аккаунта"
          testID="retry-account-check"
          onPress={() => void accountStore.restore()}
        />
      ) : null}
      {owner && <TodayTasks owner={owner} />}
    </Screen>
  )
})
