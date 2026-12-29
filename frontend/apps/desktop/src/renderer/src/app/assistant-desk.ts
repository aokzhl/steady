import { currentAccount } from '@/modules/account'
import type { AssistantDesk } from '@/modules/assistant'
import { settings } from '@/modules/settings'
import type { OpenSpace, WindowPlace } from '@/modules/tasks'

/**
 * What the Assistant has to do with the rest of the window: it sees what is open, and opens tasks and screens. It
 * only opens them: to sign out or to type a password is for the user.
 */
export const assistantDesk = (space: OpenSpace, place: WindowPlace): AssistantDesk => ({
  seen: () => space.seen,
  openTask: space.openTask,
  openScreen(screen) {
    if (screen.kind === 'list') return place.showList(screen.list)
    if (screen.kind === 'project') return place.showList({ project: screen.id })
    if (screen.kind === 'label') return place.showList({ label: screen.id })
    if (screen.kind === 'module') return place.showModule(screen.module)
    if (screen.kind === 'settings') return settings.show(true)
    if (screen.kind === 'task') return void space.openOccurrence(screen.occurrence)
    // «Аккаунт Steady», with the sign-in only when the session is over.
    currentAccount.askSignIn(true)
  },
})
