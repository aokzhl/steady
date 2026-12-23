import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { AccountMenu } from '@/modules/account'
import { PendingResults } from '@/modules/focus'
import { guestImports } from '@/modules/guest-import'
import { guestMoveEnds, unsentAccountChanges } from '@/modules/task-space'
import { saveUnsavedInput } from '@/shared/lib/unsaved-input'

/** Until it is known what to ask, for a moment at most: a file may be slow to open. */
const asked = () =>
  Promise.race([guestImports.looked(), new Promise((resolve) => setTimeout(resolve, 1500))])

export function AccountPage() {
  const [held, setHeld] = useState(false)
  /** «Выйти» was pressed in the settings. */
  const { signOut } = useLocalSearchParams<{ signOut?: string }>()
  return (
    <>
      <Stack.Screen options={{ gestureEnabled: !held }} />
      <AccountMenu
        // A guest who has signed in is asked first, over this page.
        close={() => void asked().then(() => router.dismissTo('/'))}
        holdScreen={setHeld}
        saveInput={async () => {
          await guestMoveEnds()
          return saveUnsavedInput()
        }}
        unsentChanges={unsentAccountChanges}
        signOutAsked={signOut !== undefined}
        pending={(owner) => <PendingResults owner={owner} />}
      />
    </>
  )
}
