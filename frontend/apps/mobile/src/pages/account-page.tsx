import { router, Stack } from 'expo-router'
import { useState } from 'react'
import { AccountMenu } from '@/modules/account'
import { PendingResults } from '@/modules/focus'
import { unsentAccountChanges } from '@/modules/task-space'
import { saveUnsavedInput } from '@/shared/lib/unsaved-input'

export function AccountPage() {
  const [held, setHeld] = useState(false)
  return (
    <>
      <Stack.Screen options={{ gestureEnabled: !held }} />
      <AccountMenu
        close={() => router.dismissTo('/')}
        holdScreen={setHeld}
        saveInput={saveUnsavedInput}
        unsentChanges={unsentAccountChanges}
        pending={(owner) => <PendingResults owner={owner} />}
      />
    </>
  )
}
