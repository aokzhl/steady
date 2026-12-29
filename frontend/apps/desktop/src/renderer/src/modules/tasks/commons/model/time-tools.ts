import type { SpaceStore } from '@steady/stores'
import { computedStruct, makeObservable, observableRef, runInAction } from 'mobx'
import type { PomodoroLaunch, SessionTool } from '@/shared/api'
import type { NoticeStore } from '@/shared/ui/notice'

const pomodoroStarted = 'Помодоро началось'

/** The task «Настроить помодоро…» was opened for; `from` gets the focus back. */
type PomodoroTarget = { occurrence: string; title: string; from: HTMLElement | null }

type TimeToolsProps = {
  stores: Pick<SpaceStore, 'focus'>
  notice: Pick<NoticeStore, 'show'>
  /** Opens an occurrence; false when it is gone. */
  onOpen: (occurrence: string) => Promise<boolean>
  /** There is no task to open. */
  onLost: () => void
}

/** The time tools of the tasks: what starts one, and the way to the task of the session. */
export class TimeTools {
  readonly focus: SpaceStore['focus']
  configuring: PomodoroTarget | null = null
  private readonly parts: TimeToolsProps

  constructor(parts: TimeToolsProps) {
    this.parts = parts
    this.focus = parts.stores.focus
    makeObservable(this, { configuring: observableRef, projectSession: computedStruct })
  }

  /** What the session means for the projects. */
  get projectSession() {
    return { project: this.focus.session?.data.project ?? null, open: this.openSession }
  }

  /** Starts a tool for an occurrence, or without a task, and tells it, or why it did not start. */
  readonly start = async (tool: SessionTool, occurrence: string | null) => {
    const failure = await this.focus.start(tool, occurrence)
    const started = tool === 'pomodoro' ? pomodoroStarted : 'Секундомер запущен'
    this.parts.notice.show({ label: failure ?? started, undo: null })
  }
  /** «Настроить помодоро…»: opens the settings to start a pomodoro with; null closes them. */
  readonly configure = (target: PomodoroTarget | null) =>
    runInAction(() => (this.configuring = target))
  /** Starts the pomodoro that was configured and tells it; the result is why it did not start. */
  readonly launch = async (launch: PomodoroLaunch) => {
    const { occurrence } = this.configuring!
    const failure = await this.focus.start('pomodoro', occurrence, launch)
    if (failure === null) this.parts.notice.show({ label: pomodoroStarted, undo: null })
    return failure
  }
  /** Opens the task of the session where the user is, else in its own list. */
  readonly openSession = async () => {
    const { notice, onOpen, onLost } = this.parts
    const owner = this.focus.session?.data.owner
    if (owner && (await onOpen(owner.occurrence))) return
    notice.show({ label: 'Не удалось открыть задачу сессии.', undo: null })
    onLost()
  }
}
