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

type ReadSession = {
  /** Null without one. */
  session: ActiveSession | null
  /** How long ago it was told, in ms; its time has gone on since. */
  passed?: number
}

/** The time tools of a space. Null of a watch tells that it cannot be read. */
export type FocusApi = {
  watchSession(listener: (read: ReadSession | null) => void): () => void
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
  /** Null takes the settings of its own away from a task. */
  saveTaskPlan(task: string, plan: PomodoroPlan | null, basedOn: number | undefined): Promise<void>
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

const planNotSaved = 'Не удалось сохранить параметры помодоро. Повторите попытку.'

/** The session of a time tool, one for the space, and the settings of the next pomodoros. */
export class FocusStore {
  /** Null without one, or until `isKnown`. */
  session: Session | null = null
  isKnown = false
  /** With the count towards the long break; null until they are read. */
  settings: PomodoroSettings | null = null
  /** Whether the settings could not be read the last time; the ones read before stay. */
  areSettingsUnreadable = false
  private readonly api: FocusApi
  private readonly ports: FocusPorts
  private readonly runner = new CommandRunner()
  private isResetting = false

  constructor(api: FocusApi, ports: FocusPorts) {
    this.api = api
    this.ports = ports
    makeAutoObservable<this, 'api' | 'ports' | 'runner' | 'isResetting'>(
      this,
      {
        ...{ api: false, ports: false, runner: false, isResetting: false },
        session: observableRef,
        settings: observableStruct,
        problem: false,
      },
      { autoBind: true },
    )
  }

  /** Why the last command of the session was not carried out. */
  problem(kind: 'session') {
    return this.runner.problem(kind)
  }

  /**
   * Follows the session and the settings until the returned stop is called. The clock of a client may stand
   * while the device sleeps: after it wakes up they are followed anew.
   */
  watch() {
    this.areSettingsUnreadable = false
    const stops = [
      this.api.watchSession(this.receiveSession),
      this.api.watchSettings(this.receiveSettings),
    ]
    return () => stops.forEach((stop) => stop())
  }

  receiveSession(read: ReadSession | null) {
    // The list of tasks tells that the space cannot be read.
    if (!read) return
    this.isKnown = true
    const { session, passed = 0 } = read
    this.session =
      session && new Session(session, this.ports.monotonic() - passed, this.api, this.runner)
  }
  receiveSettings(settings: PomodoroSettings | null) {
    this.areSettingsUnreadable = settings === null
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

  // Each of these is null once it is done, else why it is not.

  /** Changes the general settings, for the next pomodoros of this device. */
  savePlan(plan: PomodoroPlan) {
    return this.api.savePlan(plan).then(
      () => null,
      () => planNotSaved,
    )
  }
  /** Gives a task settings of its own over the ones of `basedOn`, or the general ones again with null. */
  saveTaskPlan(task: string, plan: PomodoroPlan | null, basedOn: number | undefined) {
    return this.api.saveTaskPlan(task, plan, basedOn).then(
      () => null,
      (error: unknown) => refusalOf(error) ?? planNotSaved,
    )
  }
  /** Counts the full pomodoros towards the long break anew. */
  async resetCycle(): Promise<string | null> {
    // A second press while it runs is the same command.
    if (this.isResetting) return null
    this.isResetting = true
    try {
      await this.api.resetCycle()
      return null
    } catch {
      return 'Не удалось сбросить цикл. Повторите попытку.'
    } finally {
      this.isResetting = false
    }
  }
}
