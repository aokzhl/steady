import type { AskedScreen, Seen } from '@steady/stores/assistant-api'
import { isSessionOf } from '@steady/task-sync/time-session'
import type { AssistantDesk } from '@/modules/assistant'
import type { SettingsPlace } from '@/modules/settings'
import { askToStop, ScreenTasks, seenTask, type OpenSpace } from '@/modules/tasks'

type OpenDeskProps = {
  space: OpenSpace
  settings: SettingsPlace
  /** Opens the page of the account. */
  onAccount: () => void
}

/**
 * What the Assistant has to do with the rest of the app: it sees what is open, and opens tasks over its chat and
 * screens in the place of it. It only opens them: to sign out or to type a password is for the user.
 */
export class OpenDesk implements AssistantDesk {
  /** The task that is open over the chat. */
  readonly tasks: ScreenTasks
  private readonly props: OpenDeskProps

  constructor(props: OpenDeskProps) {
    this.props = props
    this.tasks = new ScreenTasks(props.space)
  }

  /** «Настройки» hide the module, and the Assistant knows nothing of them. */
  readonly seen = () => {
    const { space, settings } = this.props
    const { seen } = space
    return settings.page !== null && seen.kind !== 'task' ? null : seen
  }
  // The cards may have a task that no list on the screen has.
  readonly openTask = (occurrence: string) => this.tasks.open(occurrence, true)
  readonly leaveTask = (left: (task: () => Seen | null) => void) => {
    const { sheet } = this.tasks
    const top = sheet?.child ?? sheet
    // It is still there after they are closed, with what has changed since.
    void top?.leave(() => left(() => top.task && seenTask(top.task)))
  }
  readonly openScreen = (screen: AskedScreen, leave: () => void) => {
    const goOn = () => {
      leave()
      // What cannot be kept in the ones under the chat is asked over them, not over the chat.
      this.props.space.leaveDetails(() => this.show(screen))
    }
    if (this.tasks.sheet) this.leaveTask(goOn)
    else goOn()
  }
  readonly stopsSession: AssistantDesk['stopsSession'] = async (tasks) => {
    const session = this.props.space.stores.focus.session?.data ?? null
    const own = tasks.find(({ taskId }) => isSessionOf(session, taskId))
    if (!session || !own) return false
    return (await askToStop(session, own)) || null
  }
  get notice() {
    return this.props.space.notice
  }
  /** Opens every task over the chat until the returned stop is called. */
  readonly openOver = () => this.props.space.openOverWith(this.openTask)

  private show(screen: AskedScreen) {
    const { space, settings, onAccount } = this.props
    const { place } = space.stores
    if (screen.kind === 'account') return onAccount()
    settings.show(screen.kind === 'settings' ? 'main' : null)
    if (screen.kind === 'list') place.openList(screen.list)
    if (screen.kind === 'project') place.openList({ project: screen.id })
    if (screen.kind === 'label') place.openList({ label: screen.id })
    if (screen.kind === 'module') place.openModule(screen.module)
    if (screen.kind === 'task')
      void space
        .showInList(screen.occurrence, 'Не удалось открыть задачу.')
        .catch((error: unknown) => console.error('Steady assistant', error))
  }
}
