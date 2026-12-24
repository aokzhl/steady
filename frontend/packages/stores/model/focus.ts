import type {
  ActiveSession,
  PomodoroPlan,
  PomodoroSettings,
  SessionAction,
  SessionTool,
} from '@steady/task-sync'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { makeAutoObservable, observableRef, observableStruct } from 'mobx'
import { CommandRunner } from './command-runner.ts'
import { Session } from './session.ts'

/** The settings of one run of a pomodoro. */
export type PomodoroLaunch = {
  plan: PomodoroPlan
  /** «Запомнить параметры для этой задачи». */
  remember: boolean
  /** With `remember`, the revision the settings were opened with. */
  basedOn: number
}

/** The time tools of a space. Null of a watch tells that it cannot be read. */
export type FocusApi = {
  watchSession(listener: (read: { session: ActiveSession | null } | null) => void): () => void
  watchSettings(listener: (settings: PomodoroSettings | null) => void): () => void
  startSession(
    tool: SessionTool,
    occurrence: string | null,
    launch: PomodoroLaunch | null,
  ): Promise<void>
  changeSession(session: string, action: SessionAction): Promise<void>
  adjustSession(session: string, minutes: number): Promise<void>
  saveSession(): Promise<void>
  savePlan(plan: PomodoroPlan): Promise<void>
  resetCycle(): Promise<void>
}

export type FocusPorts = {
  /** A clock in ms the user cannot move, as `performance.now`. */
  monotonic: () => number
}

/** Why a tool did not start. */
export const notStarted: Record<SessionTool, string> = {
  pomodoro: 'Не удалось запустить помодоро. Повторите попытку.',
  stopwatch: 'Не удалось запустить секундомер. Повторите попытку.',
}

/** The session of a time tool, one for the space, and the settings of the next pomodoros. */
export class FocusStore {
  /** Null without one, or until `isKnown`. */
  session: Session | null = null
  isKnown = false
  /** With the count towards the long break; null until they are read. */
  settings: PomodoroSettings | null = null
  private readonly api: FocusApi
  private readonly ports: FocusPorts
  private readonly runner = new CommandRunner()

  constructor(api: FocusApi, ports: FocusPorts) {
    this.api = api
    this.ports = ports
    makeAutoObservable<this, 'api' | 'ports' | 'runner'>(
      this,
      {
        ...{ api: false, ports: false, runner: false },
        session: observableRef,
        settings: observableStruct,
        problem: false,
      },
      { autoBind: true },
    )
  }

  /** Why the last command of the session or of the settings was not carried out. */
  problem(kind: 'session' | 'settings') {
    return this.runner.problem(kind)
  }

  /** Follows the session and the settings until the returned stop is called. */
  watch() {
    const stops = [
      this.api.watchSession(this.receiveSession),
      this.api.watchSettings(this.receiveSettings),
    ]
    return () => stops.forEach((stop) => stop())
  }

  receiveSession(read: { session: ActiveSession | null } | null) {
    // The list of tasks tells that the space cannot be read.
    if (!read) return
    this.isKnown = true
    this.session =
      read.session && new Session(read.session, this.ports.monotonic(), this.api, this.runner)
  }
  receiveSettings(settings: PomodoroSettings | null) {
    if (settings) this.settings = settings
  }

  /**
   * Starts a tool for an occurrence, or without a task, a pomodoro by its settings or by the ones of
   * `launch`; null once it runs, else why it does not.
   */
  async start(
    tool: SessionTool,
    occurrence: string | null,
    launch: PomodoroLaunch | null = null,
  ): Promise<string | null> {
    try {
      await this.api.startSession(tool, occurrence, launch)
      return null
    } catch (error) {
      return refusalOf(error) ?? notStarted[tool]
    }
  }

  /** Changes the general settings, for the next pomodoros of this device; true once they are saved. */
  savePlan(plan: PomodoroPlan) {
    return this.changeSettings(() => this.api.savePlan(plan))
  }
  /** Counts the full pomodoros towards the long break anew. */
  resetCycle() {
    return this.changeSettings(() => this.api.resetCycle())
  }

  private async changeSettings(send: () => Promise<void>) {
    const failure = 'Не удалось сохранить параметры. Повторите попытку.'
    return (await this.runner.run({ kind: 'settings', id: 'settings', failure, send })) !== null
  }
}
