import { isSessionOf } from '@steady/task-sync/time-session'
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
  async stopsSession(tasks) {
    const session = space.stores.focus.session?.data ?? null
    const own = tasks.find(({ taskId }) => isSessionOf(session, taskId))
    if (!own) return false
    const { taskId, isSubtask } = own
    return space.stopping.ask(session, { taskId, parent: isSubtask ? own : null })
  },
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
