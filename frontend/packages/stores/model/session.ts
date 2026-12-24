import type { ActiveSession, SessionAction } from '@steady/task-sync'
import type { CommandRunner } from './command-runner.ts'
import type { FocusApi } from './focus.ts'

const notSaved = 'Не удалось сохранить сессию. Повторите попытку.'

/**
 * The session of a time tool as the space told it at the moment `at`. It changes with the session and not
 * as its time goes on: whoever shows the time counts it from `at`.
 */
export class Session {
  readonly data: ActiveSession
  /** By the clock of `FocusPorts.monotonic`, which the user cannot move. */
  readonly at: number
  private readonly api: FocusApi
  private readonly runner: CommandRunner

  constructor(data: ActiveSession, at: number, api: FocusApi, runner: CommandRunner) {
    this.data = data
    this.at = at
    this.api = api
    this.runner = runner
  }

  get id() {
    return this.data.id
  }

  // Each tells whether it is saved. What cannot be written leaves the session on a pause, `unsaved`.

  /** Carries out an action if this is still the session of the space. */
  change(action: SessionAction) {
    return this.run(() => this.api.changeSession(this.id, action))
  }
  /** Changes what is left of the work interval by whole minutes. */
  adjust(minutes: number) {
    return this.run(() => this.api.adjustSession(this.id, minutes))
  }
  /** «Повторить» after a write that failed. */
  save() {
    return this.run(() => this.api.saveSession())
  }

  private async run(send: () => Promise<void>) {
    const done = await this.runner.run({ kind: 'session', id: this.id, failure: notSaved, send })
    return done !== null
  }
}
