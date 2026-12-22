import { observer } from 'mobx-react-lite'
import { router, usePathname } from 'expo-router'
import { useEffect } from 'react'
import { AccountAction, accountStore } from '@/modules/account'
import { ListHeading, ListsButton, NewTask, TaskListView, TasksProvider } from '@/modules/tasks'
import { Action } from '@/shared/ui/action'
import { Screen } from '@/shared/ui/screen'
import { TopBar } from '@/shared/ui/top-bar'

export const TasksPage = observer(function TasksPage() {
  const owner = accountStore.workspaceOwner
  const pathname = usePathname()
  const needsSignIn = accountStore.needsSignIn
  useEffect(() => {
    if (needsSignIn && pathname === '/') router.push('/account')
  }, [needsSignIn, pathname])
  return (
    <TasksProvider owner={owner}>
      <Screen
        bar={
          <TopBar
            menu={<ListsButton />}
            action={<AccountAction onOpen={() => router.push('/account')} />}
          />
        }
        // A new task goes to the space on screen; switching it drops an unsaved title.
        floating={owner && <NewTask key={owner} />}
      >
        <ListHeading />
        {!accountStore.ready && accountStore.checkError ? (
          <Action
            label="Повторить проверку аккаунта"
            testID="retry-account-check"
            onPress={() => void accountStore.restore()}
          />
        ) : null}
        <TaskListView />
      </Screen>
    </TasksProvider>
  )
})
