import { observer } from 'mobx-react-lite'
import { router, usePathname } from 'expo-router'
import { useEffect } from 'react'
import { AccountAction, accountStore } from '@/modules/account'
import {
  ListHeading,
  ListsButton,
  NewTask,
  SearchButton,
  TaskListView,
  TaskNotice,
  TasksProvider,
} from '@/modules/tasks'
import { Action } from '@/shared/ui/action'
import { Screen } from '@/shared/ui/screen'
import { TopBar } from '@/shared/ui/top-bar'

export const TasksPage = observer(function TasksPage() {
  const owner = accountStore.workspaceOwner
  const pathname = usePathname()
  const needsSignIn = accountStore.needsSignIn
  const checkFailed = !accountStore.ready && accountStore.checkError !== ''
  useEffect(() => {
    if (needsSignIn && pathname === '/') router.push('/account')
  }, [needsSignIn, pathname])
  return (
    <TasksProvider owner={owner} checking={!checkFailed}>
      <Screen
        bar={
          <TopBar
            // The sign-in page would open under the drawer, so a closed session closes it.
            menu={<ListsButton key={String(needsSignIn)} />}
            action={
              <>
                <SearchButton key={String(needsSignIn)} />
                <AccountAction onOpen={() => router.push('/account')} />
              </>
            }
          />
        }
        floating={<NewTask />}
        notice={<TaskNotice />}
      >
        <ListHeading />
        {checkFailed ? (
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
