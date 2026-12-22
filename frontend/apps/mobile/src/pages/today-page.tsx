import { observer } from 'mobx-react-lite'
import { router, usePathname } from 'expo-router'
import { useEffect, useState } from 'react'
import { localDay } from '@steady/task-sync/task-list'
import { AccountAction, accountStore } from '@/modules/account'
import { NewTask, TodayTasks } from '@/modules/tasks'
import { Action } from '@/shared/ui/action'
import { Screen, ScreenHeading } from '@/shared/ui/screen'
import { TopBar } from '@/shared/ui/top-bar'

/** «понедельник, 21 декабря»: the day Today shows, lowercase above its heading. */
function dayCaption(day: Date) {
  return day.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })
}

export const TodayPage = observer(function TodayPage() {
  const owner = accountStore.workspaceOwner
  const pathname = usePathname()
  const needsSignIn = accountStore.needsSignIn
  const [day] = useState(() => new Date())
  useEffect(() => {
    if (needsSignIn && pathname === '/') router.push('/account')
  }, [needsSignIn, pathname])
  return (
    <Screen
      bar={<TopBar action={<AccountAction onOpen={() => router.push('/account')} />} />}
      // A new task goes to the space on screen; switching it drops an unsaved title.
      floating={owner && <NewTask key={owner} owner={owner} day={localDay(day)} />}
    >
      <ScreenHeading caption={dayCaption(day)} title="Сегодня" />
      {!accountStore.ready && accountStore.checkError ? (
        <Action
          label="Повторить проверку аккаунта"
          testID="retry-account-check"
          onPress={() => void accountStore.restore()}
        />
      ) : null}
      {owner && <TodayTasks key={owner} owner={owner} day={localDay(day)} />}
    </Screen>
  )
})
